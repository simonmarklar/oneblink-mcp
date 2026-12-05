import { describe, expect, it } from 'vitest'
import {
  assertWriteApproved,
  formatProbeResult,
  PROBE_6_APPROVAL_FLAG,
  ProbeRefusedError,
  type ProbeResult,
} from '../scripts/probe-lib.js'

const result: ProbeResult = {
  probe: 1,
  title: 'Organisations',
  request: 'GET /organisations',
  tokenType: 'access',
  status: 200,
  conclusion: 'accepted',
}

describe('formatProbeResult', () => {
  it('emits status, token type and conclusion', () => {
    const out = formatProbeResult(result)
    expect(out).toContain('### Probe 1: Organisations')
    expect(out).toContain('Token type: access')
    expect(out).toContain('HTTP status: 200')
    expect(out).toContain('Conclusion: accepted')
  })

  it('does not emit a token value', () => {
    const token = 'eyJsecret.token.value'
    expect(formatProbeResult(result, [token])).not.toContain(token)
  })

  it('refuses to emit output that contains a token value', () => {
    const token = 'leaky-token-value'
    expect(() =>
      formatProbeResult({ ...result, conclusion: `got ${token}` }, [token]),
    ).toThrow('contains a token value')
  })
})

describe('assertWriteApproved', () => {
  it('refuses without the approval flag', () => {
    expect(() => assertWriteApproved(['6'])).toThrow(ProbeRefusedError)
  })

  it('allows the run with the approval flag', () => {
    expect(() =>
      assertWriteApproved(['6', PROBE_6_APPROVAL_FLAG]),
    ).not.toThrow()
  })
})
