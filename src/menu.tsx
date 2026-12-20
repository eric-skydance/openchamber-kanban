import { createPortal } from 'preact/compat'
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks'

type Item = {
  label: string
  icon: string
  disabled?: boolean
  divider?: boolean
  danger?: boolean
  hint?: string
} & ({ run: () => void; choices?: never } | { choices: Item[]; run?: never })

// One overlay for all overflow actions. Its DOM lives outside the clipping
// lane and the draggable card. The trigger always occupies the same space.
export function Menu({ label, disabled, items }: { label: string; disabled?: boolean; items: Item[] }) {
  const anchor = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const id = useId()
  const [open, setOpen] = useState(false)
  const [branch, setBranch] = useState<number | null>(null)
  const initial = useRef(0)
  const children = branch === null ? undefined : items[branch]?.choices
  const back = () => {
    initial.current = branch ?? 0
    setBranch(null)
  }
  const entries: Item[] = children
    ? [{ label: 'Move to column', icon: '←', run: back }, ...children]
    : items
  function close(restore = true) {
    setOpen(false)
    setBranch(null)
    if (restore) anchor.current?.focus({ preventScroll: true })
  }
  function show(start: number) {
    initial.current = start
    setOpen(true)
  }
  function buttons() {
    return [...popup.current!.querySelectorAll<HTMLButtonElement>('button')]
  }
  useLayoutEffect(() => {
    if (!open) return
    if (disabled) {
      close(false)
      return
    }
    const trigger = anchor.current!,
      panel = popup.current!
    function position() {
      const r = trigger.getBoundingClientRect()
      const visible = trigger.closest('.lanes')?.getBoundingClientRect()
      if (
        visible &&
        (r.right <= visible.left ||
          r.left >= visible.right ||
          r.bottom <= visible.top ||
          r.top >= visible.bottom)
      ) {
        close(false)
        return
      }
      const margin = 8,
        gap = 5
      const width = document.documentElement.clientWidth
      const height = document.documentElement.clientHeight
      const below = height - r.bottom - margin - gap,
        above = r.top - gap - margin
      const flip = below < panel.scrollHeight + 2 && above > below
      panel.style.maxHeight = `${Math.max(0, flip ? above : below)}px`
      panel.style.left = `${Math.max(margin, Math.min(width - panel.offsetWidth - margin, r.right - panel.offsetWidth))}px`
      panel.style.top = `${flip ? r.top - panel.offsetHeight - gap : r.bottom + gap}px`
    }
    function outside(e: Event) {
      const target = e.target as Node
      if (!panel.contains(target) && !trigger.contains(target)) close(false)
    }
    function scroll(e: Event) {
      if (panel.contains(e.target as Node)) return
      if (trigger.closest('.lane') === e.target && trigger.closest('article')) close()
      else position()
    }
    position()
    const list = buttons()
    const start = initial.current === -1 ? list.length - 1 : initial.current
    const target = list[start]?.disabled ? list.find((b) => !b.disabled) : list[start]
    target?.focus({ preventScroll: true })
    if (target)
      panel.scrollTop = Math.max(0, target.offsetTop + target.offsetHeight - panel.clientHeight)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', position)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', position)
    }
  }, [open, branch, disabled])
  return (
    <>
      <button
        class="overflow"
        ref={anchor}
        title={label}
        aria-label={label}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close() : show(0))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            show(e.key === 'ArrowUp' ? -1 : 0)
          }
        }}
      >
        ⋯
      </button>
      {open &&
        createPortal(
          <div
            ref={popup}
            id={id}
            class="popup"
            role="menu"
            aria-label={children ? 'Move to column' : label}
            onKeyDown={(e) => {
              if (e.key === 'Tab') {
                close()
                return
              }
              if (e.key === 'Escape') {
                e.preventDefault()
                close()
                return
              }
              if (e.key === 'ArrowLeft' && children) {
                e.preventDefault()
                back()
                return
              }
              const list = buttons().filter((b) => !b.disabled)
              const i = list.indexOf(document.activeElement as HTMLButtonElement)
              if (e.key === 'ArrowRight' && list[i]?.hasAttribute('aria-haspopup')) {
                e.preventDefault()
                list[i].click()
                return
              }
              const next = (
                { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 } as Record<
                  string,
                  number
                >
              )[e.key]
              if (next === undefined || !list.length) return
              e.preventDefault()
              list[(next + list.length) % list.length].focus()
            }}
          >
            {entries.map((item, i) => (
              <>
                {item.divider && <hr role="separator" />}
                <button
                  role="menuitem"
                  tabIndex={-1}
                  disabled={item.disabled}
                  aria-label={item.label}
                  aria-haspopup={item.choices ? 'menu' : undefined}
                  class={item.danger ? 'danger' : ''}
                  onClick={() => {
                    if (item.choices) {
                      initial.current = 1
                      setBranch(i)
                    } else if (children && i === 0) back()
                    else {
                      close()
                      item.run()
                    }
                  }}
                >
                  <span aria-hidden="true">{item.icon}</span>
                  <span>{item.label}</span>
                  {item.hint && <small aria-hidden="true">{item.hint}</small>}
                </button>
              </>
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}
