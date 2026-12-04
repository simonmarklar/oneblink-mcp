import { describe, expect, it, vi } from 'vitest'
import {
  APPROVAL_FLAG,
  ENV,
  ProbeApprovalError,
  formatFragment,
  runWriteProbe,
} from '../scripts/probe.js'

const TOKEN = 'eyJsecret.token.value'

describe('formatFragment', () => {
  it('writes status, token type and conclusion', () => {
    const text = formatFragment({
      probe: 1,
      title: 'Organisations',
      request: 'GET /organisations',
      tokenType: 'access token',
      status: 200,
      conclusion: 'Accepted.',
    })
    expect(text).toContain('HTTP status: 200')
    expect(text).toContain('Token type: access token')
    expect(text).toContain('Conclusion: Accepted.')
  })

  it('removes a token value that ends up in a field', () => {
    const text = formatFragment(
      {
        probe: 1,
        title: 'Organisations',
        request: `GET /organisations?t=${TOKEN}`,
        tokenType: 'access token',
        status: 200,
        conclusion: `Accepted ${TOKEN}`,
        extra: { Note: TOKEN },
      },
      [TOKEN],
    )
    expect(text).not.toContain(TOKEN)
  })
})

describe('runWriteProbe', () => {
  const env = {
    [ENV.apiOrigin]: 'https://api.example.com',
    [ENV.accessToken]: TOKEN,
    [ENV.formsAppEnvironmentId]: '1',
  }

  it('refuses to run without the approval flag and sends nothing', async () => {
    const fetchImpl = vi.fn()
    await expect(
      runWriteProbe(env, [], fetchImpl as unknown as typeof fetch),
    ).rejects.toBeInstanceOf(ProbeApprovalError)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('creates, updates and archives, and never sends DELETE', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ id: 7 }), { status: 200 }),
    )
    const out = await runWriteProbe(env, [APPROVAL_FLAG], fetchImpl)
    const methods = fetchImpl.mock.calls.map(
      (c) => (c as unknown as [URL, RequestInit])[1].method,
    )
    expect(methods).toEqual(['POST', 'PUT', 'PUT'])
    expect(out.at(-1)?.extra?.['Archive record']).toContain('Archived form 7')
    expect(formatFragment(out[0]!, [TOKEN])).not.toContain(TOKEN)
  })
})
