import { describe, expect, it } from 'vitest'
import { login } from '../scripts/probe-login.js'
import { runAll, selectProbes } from '../scripts/probe-all.js'
import { ProbeRefusedError } from '../scripts/probe-lib.js'
import { runProbe } from '../scripts/probe-runner.js'

const endpoints = {
  authorizationEndpoint: 'https://auth.example.test/oauth2/authorize',
  tokenEndpoint: 'https://auth.example.test/oauth2/token',
  issuer: 'https://iss.example.test',
}

const ACCESS = 'access-token-secret-value'
const ID = 'id-token-secret-value'

function tokenFetch(calls: string[] = []): typeof fetch {
  return (async (_url: unknown, init?: RequestInit) => {
    calls.push(String(init?.body))
    return new Response(
      JSON.stringify({ access_token: ACCESS, id_token: ID }),
      {
        status: 200,
      },
    )
  }) as typeof fetch
}

/** Simulates the browser: follows the authorize URL's redirect to the loopback server. */
function browser(mutate?: (cb: URL) => void) {
  return async (authorizeUrl: string) => {
    const u = new URL(authorizeUrl)
    const cb = new URL(u.searchParams.get('redirect_uri') as string)
    expect(cb.hostname).toMatch(/^(localhost|127\.0\.0\.1)$/)
    cb.hostname = '127.0.0.1'
    cb.searchParams.set('code', 'the-code')
    cb.searchParams.set('state', u.searchParams.get('state') as string)
    mutate?.(cb)
    await fetch(cb)
  }
}

describe('login', () => {
  it('returns tokens and sends the PKCE verifier', async () => {
    const bodies: string[] = []
    const tokens = await login({
      clientId: 'client1',
      endpoints,
      redirectHost: '127.0.0.1',
      openBrowser: browser(),
      fetch: tokenFetch(bodies),
    })
    expect(tokens).toEqual({ accessToken: ACCESS, idToken: ID })
    const form = new URLSearchParams(bodies[0])
    expect(form.get('grant_type')).toBe('authorization_code')
    expect(form.get('code')).toBe('the-code')
    expect(form.get('code_verifier')).toBeTruthy()
  })

  it('rejects a state mismatch without exchanging the code', async () => {
    const bodies: string[] = []
    await expect(
      login({
        clientId: 'client1',
        endpoints,
        openBrowser: browser((cb) => cb.searchParams.set('state', 'forged')),
        fetch: tokenFetch(bodies),
      }),
    ).rejects.toThrow(/state/)
    expect(bodies).toHaveLength(0)
  })

  it('rejects a provider error and an issuer mismatch', async () => {
    await expect(
      login({
        clientId: 'c',
        endpoints,
        openBrowser: browser((cb) =>
          cb.searchParams.set('error', 'access_denied'),
        ),
        fetch: tokenFetch(),
      }),
    ).rejects.toThrow(/access_denied/)
    await expect(
      login({
        clientId: 'c',
        endpoints,
        openBrowser: browser((cb) =>
          cb.searchParams.set('iss', 'https://evil'),
        ),
        fetch: tokenFetch(),
      }),
    ).rejects.toThrow(/issuer/)
  })

  it('never puts token values in error messages', async () => {
    const failing = (async () =>
      new Response(
        JSON.stringify({
          error: 'invalid_grant',
          access_token: '',
          detail: ACCESS,
        }),
        { status: 400 },
      )) as typeof fetch
    try {
      await login({
        clientId: 'c',
        endpoints,
        openBrowser: browser(),
        fetch: failing,
      })
      expect.unreachable()
    } catch (e) {
      expect((e as Error).message).not.toContain(ACCESS)
      expect((e as Error).message).toContain('invalid_grant')
    }
  })

  it('times out', async () => {
    await expect(
      login({
        clientId: 'c',
        endpoints,
        timeoutMs: 50,
        openBrowser: () => undefined,
        fetch: tokenFetch(),
      }),
    ).rejects.toThrow(/Timed out/)
  })
})

describe('write gate', () => {
  it('runProbe(6) refuses without --approve-write', async () => {
    let called = false
    const fetchSpy = (async () => {
      called = true
      return new Response('{}')
    }) as typeof fetch
    await expect(
      runProbe(6, {
        apiOrigin: 'https://api.example.test',
        tokens: { access: ACCESS },
        environmentId: '1',
        argv: [],
        fetch: fetchSpy,
      }),
    ).rejects.toBeInstanceOf(ProbeRefusedError)
    expect(called).toBe(false)
  })

  it('selectProbes excludes 6 without the flag and includes it with the flag', () => {
    expect(selectProbes([])).toEqual({
      probes: [1, 2, 3, 4, 5],
      write6Skipped: true,
    })
    expect(selectProbes(['--probes', '5,6']).probes).toEqual([5])
    expect(selectProbes(['--approve-write']).probes).toEqual([1, 2, 3, 4, 5, 6])
    expect(selectProbes(['--probes=1', '--approve-write']).probes).toEqual([1])
  })

  it('runAll skips probe 6 without the flag and sends no write', async () => {
    const methods: string[] = []
    const out: string[] = []
    const apiFetch = (async (_u: unknown, init?: RequestInit) => {
      methods.push(init?.method ?? 'GET')
      return new Response('{}', { status: 200 })
    }) as typeof fetch
    const code = await runAll({
      argv: ['--probes', '1,6', '--no-open'],
      env: {
        ONEBLINK_API_ORIGIN: 'https://api.example.test',
        PROBE_ACCESS_TOKEN: ACCESS,
        PROBE_ID_TOKEN: ID,
        PROBE_ENVIRONMENT_ID: '1',
      },
      reportPath: null,
      out: (t) => out.push(t),
      err: (t) => out.push(t),
      fetch: apiFetch,
    })
    expect(code).toBe(0)
    expect(out.join('')).toContain('Probe 6 skipped')
    expect(methods.every((m) => m === 'GET')).toBe(true)
    expect(out.join('')).not.toContain(ACCESS)
    expect(out.join('')).not.toContain(ID)
  })

  it('runAll reports missing settings', async () => {
    const err: string[] = []
    const code = await runAll({
      argv: ['--probes', '2'],
      env: {
        ONEBLINK_API_ORIGIN: 'https://api.example.test',
        PROBE_ACCESS_TOKEN: ACCESS,
        PROBE_ID_TOKEN: ID,
      },
      reportPath: null,
      out: () => undefined,
      err: (t) => err.push(t),
    })
    expect(code).toBe(1)
    expect(err.join('')).toContain('PROBE_ENVIRONMENT_ID')
  })
})
