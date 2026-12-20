import { createServer } from 'node:http'
import { z } from 'zod'
import { Store, pair, target, explain } from './access.ts'
import { view, applyEdit, command } from './markdown.ts'
import { preview } from './preview.ts'

const {
  OPENCHAMBER_SERVICE_PORT: port,
  OPENCHAMBER_SERVICE_TOKEN: token,
  OPENCHAMBER_SERVICE_DATA_DIR: data,
} = process.env
if (!port || !token || !data) throw Error('Start Kanban through OpenChamber.')
const store = new Store(data)
const create = target.extend({ title: z.string(), columns: z.array(z.string()) })
const editRequest = target.extend({ revision: z.string(), command })
async function run(path: string, input: unknown) {
  switch (path) {
    case '/setup':
      return { path: store.configPath }
    case '/scan':
      return store.scan(pair.parse(input))
    case '/read':
      return view(await store.read(target.parse(input)))
    case '/preview':
      return preview(store, input)
    case '/revision':
      return { revision: (await store.read(target.parse(input))).revision }
    case '/create': {
      const t = create.parse(input)
      return view(await store.save(t, t))
    }
    case '/edit': {
      const t = editRequest.parse(input)
      let focus: string | undefined
      const saved = await store.save(t, {
        revision: t.revision,
        change: (text) => {
          const result = applyEdit(text, t.command)
          focus = result.focus
          return result.text
        },
      })
      return { ...view(saved), focus }
    }
    default:
      throw Error('Unknown board operation.')
  }
}
createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json')
  if (req.headers.authorization !== `Bearer ${token}`) {
    res.writeHead(403).end('{}')
    return
  }
  if (req.method === 'GET' && req.url === '/health') {
    res.end('{}')
    return
  }
  if (req.method !== 'POST') {
    res.writeHead(405).end('{}')
    return
  }
  try {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > 64000) throw Error('Request too large.')
    }
    const result = await run(req.url!, JSON.parse(body || '{}'))
    res.end(JSON.stringify(result))
  } catch (e) {
    res
      .writeHead(400)
      .end(JSON.stringify({ error: e instanceof z.ZodError ? 'Invalid board request.' : explain(e) }))
  }
}).listen(Number(port), '127.0.0.1')
