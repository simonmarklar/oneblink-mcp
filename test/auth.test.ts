import { beforeAll, describe, expect, it } from 'vitest'
import {
  authenticate,
  buildChallenge,
  extractBearerToken,
} from '../src/auth.js'
import { issuerUrl } from '../src/config.js'
import {
  TEST_CONFIG,
  createKeys,
  createTestVerifier,
  signToken,
  validClaims,
  type TestKeys,
} from './helpers/tokens.js'

describe('authenticate', () => {
  let keys: TestKeys
  let verifier: ReturnType<typeof createTestVerifier>

  beforeAll(() => {
    keys = createKeys()
    verifier = createTestVerifier(keys)
  })

  const run = (header: string | null) =>
    authenticate(header, verifier, TEST_CONFIG)

  it('accepts a valid access token', async () => {
    const token = signToken(keys, validClaims())
    const result = await run(`Bearer ${token}`)
    expect(result).toMatchObject({
      ok: true,
      auth: {
        sub: 'user-sub-1',
        username: 'jane',
        clientId: TEST_CONFIG.allowedClientIds[0],
        scopes: ['openid', 'email'],
      },
    })
  })

  it('returns a bare 401 when no token is sent', async () => {
    expect(await run(null)).toEqual({ ok: false, status: 401 })
  })

  it('rejects a malformed header', async () => {
    expect(await run('Basic abc')).toEqual({
      ok: false,
      status: 401,
      error: 'invalid_token',
    })
  })

  const invalid: Array<[string, Record<string, unknown>]> = [
    ['expired', { exp: Math.floor(Date.now() / 1000) - 3600 }],
    ['wrong issuer', { iss: `${issuerUrl(TEST_CONFIG)}X` }],
    ['wrong client', { client_id: 'otherclient1234567890' }],
    ['an ID token', { token_use: 'id', aud: TEST_CONFIG.allowedClientIds[0] }],
  ]
  it.each(invalid)('rejects a token that is %s', async (_name, overrides) => {
    const token = signToken(keys, validClaims(overrides))
    expect(await run(`Bearer ${token}`)).toEqual({
      ok: false,
      status: 401,
      error: 'invalid_token',
    })
  })

  it('rejects a token signed by another key', async () => {
    const token = signToken(createKeys(), validClaims())
    expect(await run(`Bearer ${token}`)).toMatchObject({
      ok: false,
      status: 401,
      error: 'invalid_token',
    })
  })

  it('rejects a tampered token', async () => {
    const token = signToken(keys, validClaims())
    const [header, , signature] = token.split('.')
    const forged = Buffer.from(
      JSON.stringify(validClaims({ sub: 'someone-else' })),
    ).toString('base64url')
    expect(await run(`Bearer ${header}.${forged}.${signature}`)).toMatchObject({
      ok: false,
      status: 401,
    })
  })

  it('returns 403 when a required scope is missing', async () => {
    const token = signToken(keys, validClaims({ scope: 'email' }))
    expect(await run(`Bearer ${token}`)).toEqual({
      ok: false,
      status: 403,
      error: 'insufficient_scope',
    })
  })
})

describe('extractBearerToken', () => {
  it('reads the token case-insensitively', () => {
    expect(extractBearerToken('bearer abc.def.ghi')).toBe('abc.def.ghi')
  })
  it('rejects other schemes and empty values', () => {
    expect(extractBearerToken(null)).toBeUndefined()
    expect(extractBearerToken('Bearer')).toBeUndefined()
    expect(extractBearerToken('Basic abc')).toBeUndefined()
  })
})

describe('buildChallenge', () => {
  it('includes the metadata URL and scope', () => {
    expect(
      buildChallenge({
        resourceMetadataUrl: 'https://x.example/meta',
        scopes: ['openid', 'email'],
      }),
    ).toBe(
      'Bearer resource_metadata="https://x.example/meta", scope="openid email"',
    )
  })
  it('includes the error code when present', () => {
    expect(
      buildChallenge({
        resourceMetadataUrl: 'https://x.example/meta',
        scopes: ['openid'],
        error: 'invalid_token',
      }),
    ).toContain('error="invalid_token", resource_metadata=')
  })
})
