import { describe, expect, it, vi } from 'vitest'
import {
  APPROVAL_FLAG,
  ProbeError,
  assertWriteApproved,
  formatProbeResult,
  main,
  redact,
} from '../scripts/probe.js'

const TOKEN = 'eyJ.fake-token-value.sig'

describe('formatProbeResult', () => {
  it('never emits a token value, even if one leaks into a field', () => {
    const md = formatProbeResult(
      {
        probe: 1,
        title: 'Organisations',
        request: `GET /organisations?t=${TOKEN}`,
        tokenType: 'access',
        status: 200,
        conclusion: `Accepted ${TOKEN}`,
      },
      [TOKEN],
    )
    expect(md).not.toContain(TOKEN)
    expect(md).toContain('HTTP status: 200')
    expect(md).toContain('Token type: access')
  })

  it('redact ignores undefined secrets', () => {
    expect(redact('abc', [undefined, ''])).toBe('abc')
  })
})

describe('Probe 6 approval', () => {
  it('refuses without the approval flag', () => {
    expect(() => assertWriteApproved(['6'])).toThrow(ProbeError)
  })

  it('allows with the approval flag', () => {
    expect(() => assertWriteApproved(['6', APPROVAL_FLAG])).not.toThrow()
  })

  it('makes no request when run without the flag', async () => {
    const fetchImpl = vi.fn()
    await expect(
      main(
        ['6'],
        {
          ONEBLINK_API_ORIGIN: 'https://api.example.com',
          PROBE_ACCESS_TOKEN: TOKEN,
        },
        fetchImpl as unknown as typeof fetch,
      ),
    ).rejects.toThrow(/approval flag/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('main', () => {
  it('sends the token only as a header and never outputs it', async () => {
    const fetchImpl = vi.fn(async () => new Response('[]', { status: 200 }))
    const md = await main(
      ['1'],
      {
        ONEBLINK_API_ORIGIN: 'https://api.example.com',
        PROBE_ACCESS_TOKEN: TOKEN,
        PROBE_ID_TOKEN: `${TOKEN}-id`,
      },
      fetchImpl as unknown as typeof fetch,
    )
    expect(md).not.toContain(TOKEN)
    expect(md).toContain('HTTP status: 200')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('rejects a non-https origin', async () => {
    await expect(
      main(['1'], { ONEBLINK_API_ORIGIN: 'http://api.example.com' }),
    ).rejects.toThrow(ProbeError)
  })
})
