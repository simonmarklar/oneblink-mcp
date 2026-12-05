import { describe, expect, it } from 'vitest'
import type { ProbeResult } from '../scripts/probe-lib.js'
import {
  buildReportBlock,
  deriveSummary,
  REPORT_END,
  REPORT_START,
  replaceReportBlock,
} from '../scripts/probe-report-lib.js'

const results: ProbeResult[] = [
  {
    probe: 1,
    title: 'Organisations',
    request: 'GET /organisations',
    tokenType: 'access',
    status: 401,
    conclusion: 'rejected (401, token not accepted)',
  },
  {
    probe: 5,
    title: "Another organisation's forms",
    request: 'GET /v2/forms',
    tokenType: 'access',
    status: 403,
    conclusion: 'denied (403) Scoping_Enforced = true',
  },
]

const input = {
  date: '2025-01-02T03:04:05.000Z',
  apiOrigin: 'https://auth-api.test.blinkm.io',
  results,
  writeApproved: false,
  secrets: ['tok-secret'],
}

describe('report block', () => {
  it('derives the summary and omits write approval when not approved', () => {
    const block = buildReportBlock(input)
    expect(block).toContain('API host: auth-api.test.blinkm.io')
    expect(block).toContain(
      'rejected the access token (stop all later tasks if yes): yes',
    )
    expect(block).toContain('Scoping_Enforced: true')
    expect(block).toContain(
      'Probe 6 accepted the access token for writes (task 12 runs only if yes): not run',
    )
    expect(block).toContain('not requested')
  })

  it('records approval only when the flag was used', () => {
    expect(buildReportBlock({ ...input, writeApproved: true })).toContain(
      'approved via --approve-write flag on 2025-01-02',
    )
  })

  it('throws when a token value is present', () => {
    expect(() =>
      buildReportBlock({
        ...input,
        results: [{ ...results[0]!, conclusion: 'leak tok-secret' }],
      }),
    ).toThrow(/token value/)
  })
})

describe('replaceReportBlock', () => {
  const block = buildReportBlock(input)
  const doc = `# Title\n\n${REPORT_START}\nold\n${REPORT_END}\n\nafter\n`

  it('replaces between markers and is idempotent', () => {
    const once = replaceReportBlock(doc, block)
    expect(once).not.toContain('old')
    expect(once).toContain('after')
    expect(replaceReportBlock(once, block)).toBe(once)
  })

  it('appends when markers are missing', () => {
    const out = replaceReportBlock('# Title\n', block)
    expect(out.startsWith('# Title\n')).toBe(true)
    expect(out).toContain(REPORT_START)
    expect(out).toContain(REPORT_END)
    expect(replaceReportBlock(out, block)).toBe(out)
  })

  it('preserves CRLF', () => {
    const crlf = doc.replace(/\n/g, '\r\n')
    const out = replaceReportBlock(crlf, block)
    expect(out).not.toMatch(/[^\r]\n/)
  })
})

describe('deriveSummary with failed requests', () => {
  it('reports inconclusive when a relevant status is null', () => {
    const lines = deriveSummary({
      ...input,
      results: [
        { ...results[0], status: null } as ProbeResult,
        {
          probe: 3,
          title: 'Submission data',
          request: 'GET /submissions/1',
          tokenType: 'access',
          status: null,
          conclusion: 'no response',
        },
      ],
    })
    const text = lines.join('\n')
    expect(text).toContain('(stop all later tasks if yes): inconclusive')
    expect(text).toContain('(task 10 runs only if yes): inconclusive')
  })
})
