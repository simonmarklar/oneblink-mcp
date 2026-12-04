import type { APIGatewayProxyEventV2 } from 'aws-lambda'
import { describe, expect, it } from 'vitest'
import { toRequest } from '../src/event.js'

function event(
  overrides: Partial<APIGatewayProxyEventV2> = {},
  domain = 'abc123.lambda-url.ap-southeast-2.on.aws',
) {
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: '/mcp',
    rawQueryString: 'a=1',
    headers: {
      host: 'evil.example',
      authorization: 'Bearer x',
      'content-type': 'application/json',
    },
    isBase64Encoded: false,
    body: '{"a":1}',
    requestContext: {
      domainName: domain,
      requestId: 'req-1',
      http: {
        method: 'POST',
        path: '/mcp',
        protocol: 'HTTP/1.1',
        sourceIp: '1.2.3.4',
        userAgent: 't',
      },
    },
    ...overrides,
  } as unknown as APIGatewayProxyEventV2
}

describe('toRequest', () => {
  it('builds the origin from the platform domain and ignores Host', async () => {
    const { request, origin } = toRequest(event())
    expect(origin).toBe('https://abc123.lambda-url.ap-southeast-2.on.aws')
    expect(request.url).toBe(`${origin}/mcp?a=1`)
    expect(request.headers.get('host')).not.toBe('evil.example')
    expect(request.headers.get('authorization')).toBe('Bearer x')
    expect(await request.text()).toBe('{"a":1}')
  })

  it('decodes base64 bodies', async () => {
    const { request } = toRequest(
      event({
        isBase64Encoded: true,
        body: Buffer.from('hello').toString('base64'),
      }),
    )
    expect(await request.text()).toBe('hello')
  })

  it('does not send a body with GET', () => {
    const base = event()
    const get = event({
      requestContext: {
        ...base.requestContext,
        http: { ...base.requestContext.http, method: 'GET' },
      },
    })
    expect(() => toRequest(get)).not.toThrow()
  })

  it('rejects an unexpected domain', () => {
    expect(() => toRequest(event({}, 'evil.example'))).toThrow(
      'Unexpected request domain',
    )
  })
})
