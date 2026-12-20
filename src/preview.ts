import { z } from 'zod'
import { Store, target } from './access.ts'
import { cardLines, destination } from './links.ts'
import { view } from './markdown.ts'

const previewRequest = target.extend({
  card: z.string(),
  revision: z.string(),
  href: z.string().min(1).max(4096),
  wiki: z.boolean(),
  destinationBinding: z.string(),
})

export async function preview(store: Store, input: unknown) {
  const request = previewRequest.parse(input)
  const source = await store.read(request)
  if (source.revision !== request.revision)
    throw Error('Board changed. Refresh before opening this link.')
  const board = view(source)
  const card = [...board.lanes.flatMap((l) => l.cards), ...board.archiveCards].find(
    (c) => c.id === request.card,
  )
  const linked =
    card &&
    cardLines(card).some(({ tokens }) =>
      tokens.some(({ link }) => link?.href === request.href && link.wiki === request.wiki),
    )
  if (!linked) throw Error('Link not found on the saved card.')
  const dest = destination(request, request, request.name, await store.projects())
  if (!dest) throw Error('The link does not identify a registered project document.')
  const text = await store.linkedDocument(dest.project, request.destinationBinding, dest.path)
  if ((await store.read(request)).revision !== request.revision)
    throw Error('Board changed. Refresh before opening this link.')
  return { text }
}
