import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { issuerUrl } from '../src/config.js'
import type { LogFields, Logger } from '../src/logger.js'
import {
  TEST_CONFIG,
  createKeys,
  createTestVerifier,
  signToken,
  validClaims,
  type TestKeys,
} from './helpers/tokens.js'

const ORIGIN = 'https://abc123.lambda-url.ap-southeast-2.on.aws'
const context = { origin: ORIGIN, requestId: 'req-1' }

function setup(config = TEST_CONFIG) {
  const keys = createKeys()
  const logs: Array<{ event: string; fields: LogFields }> = []
  const logger: Logger = {
    info: (event, fields) => logs.push({ event, fields }),
    error: (event, fields) => logs.push({ event, fields }),
  }
  const app = createApp({
    config,
    verifier: createTestVerifier(keys, config),
    logger,
  })
  return { keys, logs, app }
}

function mcpRequest(
  token: string | undefined,
  body: unknown,
  init: RequestInit = {},
) {
  return new Request(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    ...init,
  })
}

describe('routing', () => {
  it('returns a JSON 404 for unknown routes', async () => {
    const { app } = setup()
    const response = await app(new Request(`${ORIGIN}/`), context)
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'not_found' })
  })

  it('serves protected resource metadata without a token', async () => {
    const { app } = setup()
    for (const path of [
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp',
    ]) {
      const response = await app(new Request(`${ORIGIN}${path}`), context)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        resource: `${ORIGIN}/mcp`,
        authorization_servers: [issuerUrl(TEST_CONFIG)],
        scopes_supported: ['openid'],
        bearer_methods_supported: ['header'],
      })
    }
  })

  it('builds metadata from the trusted origin, not the request URL', async () => {
    const { app } = setup()
    const response = await app(
      new Request('https://evil.example/.well-known/oauth-protected-resource', {
        headers: { host: 'evil.example' },
      }),
      context,
    )
    const body = (await response.json()) as { resource: string }
    expect(body.resource).toBe(`${ORIGIN}/mcp`)
  })

  it('only allows GET on metadata', async () => {
    const { app } = setup()
    const response = await app(
      new Request(`${ORIGIN}/.well-known/oauth-protected-resource`, {
        method: 'POST',
      }),
      context,
    )
    expect(response.status).toBe(405)
  })
})

describe('/mcp authentication', () => {
  it('challenges a request with no token', async () => {
    const { app } = setup()
    const response = await app(mcpRequest(undefined, {}), context)
    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp", scope="openid"`,
    )
    expect(await response.json()).toEqual({ error: 'unauthorized' })
  })

  it('returns invalid_token for a bad token', async () => {
    const { app } = setup()
    const response = await app(mcpRequest('abc.def.ghi', {}), context)
    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toContain(
      'error="invalid_token"',
    )
  })

  it('returns 403 with insufficient_scope', async () => {
    const { app, keys } = setup()
    const token = signToken(keys, validClaims({ scope: 'email' }))
    const response = await app(mcpRequest(token, {}), context)
    expect(response.status).toBe(403)
    expect(response.headers.get('www-authenticate')).toContain(
      'error="insufficient_scope"',
    )
  })

  it('rejects an unexpected Origin header', async () => {
    const { app, keys } = setup()
    const token = signToken(keys, validClaims())
    const request = mcpRequest(
      token,
      {},
      {
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
          origin: 'https://evil.example',
        },
      },
    )
    const response = await app(request, context)
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'forbidden_origin' })
  })

  it('accepts a configured Origin', async () => {
    const config = {
      ...TEST_CONFIG,
      allowedOrigins: ['https://app.example.com'],
    }
    const { app, keys } = setup(config)
    const token = signToken(keys, validClaims())
    const response = await app(
      mcpRequest(
        token,
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        {
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            authorization: `Bearer ${token}`,
            origin: 'https://app.example.com',
          },
        },
      ),
      context,
    )
    expect(response.status).toBe(200)
  })

  it('does not allow GET or DELETE on /mcp for an authenticated caller', async () => {
    const { app, keys } = setup()
    const token = signToken(keys, validClaims())
    for (const method of ['GET', 'DELETE']) {
      const response = await app(
        new Request(`${ORIGIN}/mcp`, {
          method,
          headers: { authorization: `Bearer ${token}` },
        }),
        context,
      )
      expect(response.status).toBe(405)
    }
  })
})

describe('MCP endpoint', () => {
  let keys: TestKeys
  let app: ReturnType<typeof setup>['app']

  beforeAll(() => {
    ;({ keys, app } = setup())
  })

  it('lists the whoami tool', async () => {
    const token = signToken(keys, validClaims())
    const response = await app(
      mcpRequest(token, { jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      context,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      result: { tools: Array<{ name: string }> }
    }
    expect(body.result.tools.map((tool) => tool.name)).toEqual(['whoami'])
  })

  it('returns only the caller identity from whoami', async () => {
    const token = signToken(keys, validClaims())
    const response = await app(
      mcpRequest(token, {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'whoami', arguments: {} },
      }),
      context,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      result: { content: Array<{ text: string }> }
    }
    const text = body.result.content[0]?.text ?? ''
    expect(JSON.parse(text)).toEqual({
      sub: 'user-sub-1',
      username: 'jane',
      client_id: TEST_CONFIG.allowedClientIds[0],
      scope: 'openid email',
    })
    expect(text).not.toContain(token)
  })
})

describe('audit logging and errors', () => {
  it('logs one entry per request without the token', async () => {
    const { app, keys, logs } = setup()
    const token = signToken(keys, validClaims())
    await app(
      mcpRequest(token, { jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      context,
    )
    expect(logs).toHaveLength(1)
    expect(logs[0]?.fields).toMatchObject({
      requestId: 'req-1',
      outcome: 'ok',
      status: 200,
      sub: 'user-sub-1',
      clientId: TEST_CONFIG.allowedClientIds[0],
    })
    expect(JSON.stringify(logs)).not.toContain(token)
    expect(JSON.stringify(logs)).not.toContain(token.split('.')[1] ?? 'x')
  })

  it('logs rejected requests with an outcome', async () => {
    const { app, logs } = setup()
    await app(mcpRequest(undefined, {}), context)
    await app(mcpRequest('abc.def.ghi', {}), context)
    expect(logs.map((entry) => entry.fields.outcome)).toEqual([
      'unauthenticated',
      'invalid_token',
    ])
  })

  it('returns a generic 500 and logs only the error name', async () => {
    const keys = createKeys()
    const logs: Array<{ event: string; fields: LogFields }> = []
    const logger: Logger = {
      info: (event, fields) => logs.push({ event, fields }),
      error: (event, fields) => logs.push({ event, fields }),
    }
    const app = createApp({
      config: TEST_CONFIG,
      verifier: createTestVerifier(keys),
      logger,
      mcpHandler: () => {
        throw new Error('secret internal detail')
      },
    })
    const token = signToken(keys, validClaims())
    const response = await app(mcpRequest(token, {}), context)
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'internal_error' })
    expect(JSON.stringify(logs)).not.toContain('secret internal detail')
    expect(logs[0]).toMatchObject({
      event: 'request_failed',
      fields: { outcome: 'error', error: 'Error' },
    })
  })
})

describe('consoleLogger', () => {
  it('writes single-line JSON and strips control characters', async () => {
    const { consoleLogger } = await import('../src/logger.js')
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    consoleLogger.info('request', {
      requestId: 'r1',
      outcome: 'ok',
      method: 'GET',
      path: '/a\nb',
      status: 200,
    })
    const line = spy.mock.calls[0]?.[0] as string
    spy.mockRestore()
    expect(line.includes('\n')).toBe(false)
    expect(JSON.parse(line)).toMatchObject({ path: '/a b', level: 'info' })
  })
})
