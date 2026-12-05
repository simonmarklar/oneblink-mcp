import { describe, expect, it } from 'vitest'
import { missingSettings, runAll } from '../scripts/probe-all.js'

const baseEnv = {
  ONEBLINK_API_ORIGIN: 'https://api.example.com',
  PROBE_USER_POOL_ID: 'ap-southeast-2_abc',
  PROBE_CONSOLE_CLIENT_ID: 'console',
  PROBE_ENVIRONMENT_ID: '5',
  PROBE_ACCESS_TOKEN: 'tok-access-value',
  PROBE_ID_TOKEN: 'tok-id-value',
}

describe('missingSettings', () => {
  it('requires the pool ID for Probe 4 without an app token', () => {
    expect(
      missingSettings([4], { ONEBLINK_API_ORIGIN: 'https://a.example.com' }),
    ).toContain('PROBE_USER_POOL_ID')
    expect(
      missingSettings([4], {
        ONEBLINK_API_ORIGIN: 'https://a.example.com',
        PROBE_APP_ACCESS_TOKEN: 'x',
      }),
    ).not.toContain('PROBE_USER_POOL_ID')
  })
})

describe('runAll Probe 6', () => {
  it('exits non-zero when the created form cannot be archived', async () => {
    const calls: string[] = []
    const fakeFetch = (async (url: URL | string, init?: RequestInit) => {
      calls.push(`${init?.method} ${new URL(String(url)).pathname}`)
      if (init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 42 }), { status: 200 })
      }
      return new Response('{}', { status: 500 })
    }) as typeof fetch
    const out: string[] = []
    const err: string[] = []
    const code = await runAll({
      argv: ['--probes', '6', '--approve-write'],
      env: baseEnv,
      reportPath: null,
      out: (t) => out.push(t),
      err: (t) => err.push(t),
      fetch: fakeFetch,
    })
    expect(code).toBe(1)
    expect(calls).toEqual(['POST /forms', 'PUT /forms/42'])
    expect(err.join('')).toContain('not archived')
    expect(out.join('') + err.join('')).not.toContain('tok-access-value')
  })

  it('exits zero when archive succeeds', async () => {
    const fakeFetch = (async (_url: URL | string, init?: RequestInit) =>
      new Response(JSON.stringify({ id: 42 }), {
        status: init?.method === 'POST' ? 201 : 200,
      })) as typeof fetch
    const code = await runAll({
      argv: ['--probes', '6', '--approve-write'],
      env: baseEnv,
      reportPath: null,
      out: () => undefined,
      err: () => undefined,
      fetch: fakeFetch,
    })
    expect(code).toBe(0)
  })
})
