import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { createApp } from './app.js'
import type { Config } from './config.js'
import { createStaticTokenVerifier } from './local-auth.js'
import { consoleLogger } from './logger.js'

// Local development server. Listens on loopback only and authenticates with
// the shared secret in LOCAL_MCP_TOKEN. The Lambda does not use this file.
const HOST = '127.0.0.1'
const MAX_BODY_BYTES = 1024 * 1024

const port = Number(process.env.PORT ?? '3000')
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer from 1 to 65535')
}
const token = process.env.LOCAL_MCP_TOKEN
if (!token) {
  throw new Error('LOCAL_MCP_TOKEN is required')
}

const config: Config = {
  userPoolId: 'local_dev',
  region: 'local',
  allowedClientIds: ['local-dev-client'],
  scopes: ['openid'],
  allowedOrigins: [],
}
const app = createApp({
  config,
  verifier: createStaticTokenVerifier(token, config.scopes),
  logger: consoleLogger,
})
const origin = `http://${HOST}:${port}`

async function readBody(
  stream: AsyncIterable<Buffer | string>,
): Promise<Buffer | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_BODY_BYTES) return undefined
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

const server = createServer((req, res) => {
  void (async () => {
    try {
      const headers = new Headers()
      for (const [name, value] of Object.entries(req.headers)) {
        if (value === undefined || name === 'host') continue
        headers.set(name, Array.isArray(value) ? value.join(', ') : value)
      }
      const method = req.method ?? 'GET'
      let body: Buffer | undefined
      if (method !== 'GET' && method !== 'HEAD') {
        body = await readBody(req)
        if (body === undefined) {
          res.writeHead(413).end()
          return
        }
      }
      const response = await app(
        new Request(`${origin}${req.url ?? '/'}`, { method, headers, body }),
        { origin, requestId: randomUUID() },
      )
      const outHeaders: Record<string, string> = {}
      response.headers.forEach((value, name) => {
        outHeaders[name] = value
      })
      res.writeHead(response.status, outHeaders)
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch {
      res.writeHead(500).end()
    }
  })()
})

server.listen(port, HOST, () => {
  console.log(`oneblink-mcp (local) listening on ${origin}/mcp`)
})
