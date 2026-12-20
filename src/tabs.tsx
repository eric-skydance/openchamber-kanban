import { useRef, useState } from 'preact/hooks'
import { key, type Entry } from './shared.ts'

type Props = {
  tabs: Entry[]
  current?: Entry
  disabled: boolean
  select: (entry: Entry) => void
  reorder: (order: string[]) => void
}

export function ProjectTabs({ tabs, current, disabled, select, reorder }: Props) {
  const nav = useRef<HTMLElement>(null)
  const drag = useRef('')
  const [gap, setGap] = useState(-1)
  const keys = tabs.map(key)
  const clear = () => {
    drag.current = ''
    setGap(-1)
  }
  function move(from: number, to: number) {
    clear()
    if (disabled || from < 0 || from === to || to < 0 || to >= keys.length) return
    const next = [...keys]
    next.splice(to, 0, ...next.splice(from, 1))
    reorder(next)
    nav.current?.querySelectorAll('button')[to]?.focus()
  }
  function position(i: number, button: HTMLButtonElement, x: number) {
    const rect = button.getBoundingClientRect()
    return x < rect.left + rect.width / 2 ? i : i + 1
  }
  return (
    <nav ref={nav} aria-label="Project boards">
      {tabs.map((p, i) => (
        <button
          key={keys[i]}
          disabled={disabled}
          aria-pressed={p.id === current?.id}
          aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
          title={`${p.directory}\nDrag or use Alt + ←/→ to reorder`}
          draggable={!disabled && tabs.length > 1}
          class={gap === i ? 'drop-left' : gap === tabs.length && i === gap - 1 ? 'drop-right' : ''}
          onClick={() => select(p)}
          onKeyDown={(e) => {
            if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
            e.preventDefault()
            move(i, i + (e.key === 'ArrowLeft' ? -1 : 1))
          }}
          onDragStart={(e) => {
            drag.current = keys[i]
            e.dataTransfer!.effectAllowed = 'move'
            e.dataTransfer!.setData('application/x-kanban-tab', 'move')
          }}
          onDragOver={(e) => {
            if (!drag.current || disabled) return
            e.preventDefault()
            setGap(position(i, e.currentTarget, e.clientX))
          }}
          onDragLeave={() => setGap(-1)}
          onDragEnd={clear}
          onDrop={(e) => {
            if (!drag.current) return
            e.preventDefault()
            const from = keys.indexOf(drag.current)
            const at = position(i, e.currentTarget, e.clientX)
            move(from, at > from ? at - 1 : at)
          }}
        >
          {p.label}
        </button>
      ))}
    </nav>
  )
}
