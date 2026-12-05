import { describe, expect, it } from 'vitest'
import {
  buildAuthorizeUrl,
  codeChallengeS256,
  discoveryUrl,
  issuerFor,
  parseDiscovery,
  parseEnvFile,
  parseStackOutputs,
  parseTokenResponse,
  readCdkContext,
  scrub,
  serializeEnvFile,
  summarizeClaims,
} from '../scripts/probe-setup-lib.js'

function fakeJwt(payload: object): string {
  const enc = (o: object) =>
    Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${enc({ alg: 'none' })}.${enc(payload)}.sig-secret-part`
}

describe('env file', () => {
  it('parses CRLF, comments, quotes and export', () => {
    const text =
      '# comment\r\nA=1\r\nexport B="two words"\r\nC=\'x # y\'\r\nD=val # trailing\r\n\r\nE="q\\"uote"\r\n'
    expect(parseEnvFile(text)).toEqual({
      A: '1',
      B: 'two words',
      C: 'x # y',
      D: 'val',
      E: 'q"uote',
    })
  })

  it('round-trips values and skips empty ones', () => {
    const values = { A: 'plain', B: 'has space "and quotes"', C: '' }
    const out = serializeEnvFile(values, 'header', '\r\n')
    expect(out).toContain('\r\n')
    expect(parseEnvFile(out)).toEqual({
      A: 'plain',
      B: 'has space "and quotes"',
    })
  })

  it('refuses to serialize token-like keys', () => {
    expect(() => serializeEnvFile({ PROBE_ACCESS_TOKEN: 'x' })).toThrow()
  })
})

describe('cdk and stack outputs', () => {
  it('reads context with empty allowedClientIds', () => {
    expect(
      readCdkContext({
        context: { userPoolId: 'ap-southeast-2_Abc', allowedClientIds: '' },
      }),
    ).toEqual({ userPoolId: 'ap-southeast-2_Abc', allowedClientIds: [] })
  })

  it('splits allowedClientIds', () => {
    expect(
      readCdkContext({ context: { allowedClientIds: 'a, b,,c' } })
        .allowedClientIds,
    ).toEqual(['a', 'b', 'c'])
  })

  it('parses describe-stacks outputs', () => {
    expect(
      parseStackOutputs({
        Stacks: [
          {
            Outputs: [
              { OutputKey: 'FunctionUrl', OutputValue: 'https://f/' },
              { OutputKey: 'McpServerUrl', OutputValue: 'https://f/mcp' },
            ],
          },
        ],
      }),
    ).toEqual({ functionUrl: 'https://f/', mcpServerUrl: 'https://f/mcp' })
    expect(parseStackOutputs({})).toEqual({})
  })
})

describe('cognito endpoints', () => {
  it('derives issuer and discovery URLs', () => {
    expect(issuerFor('ap-southeast-2_AfFQWsYIH')).toBe(
      'https://cognito-idp.ap-southeast-2.amazonaws.com/ap-southeast-2_AfFQWsYIH',
    )
    expect(discoveryUrl('ap-southeast-2_AfFQWsYIH')).toMatch(
      /\/\.well-known\/openid-configuration$/,
    )
  })

  it('reads endpoints from discovery', () => {
    expect(
      parseDiscovery({
        authorization_endpoint: 'https://a/authorize',
        token_endpoint: 'https://a/token',
        issuer: 'https://iss',
      }),
    ).toEqual({
      authorizationEndpoint: 'https://a/authorize',
      tokenEndpoint: 'https://a/token',
      issuer: 'https://iss',
    })
  })

  it('falls back to the hosted domain, or asks for it', () => {
    expect(() => parseDiscovery({ issuer: 'x' })).toThrow(
      /PROBE_COGNITO_DOMAIN/,
    )
    expect(parseDiscovery({}, 'my.auth.example.com/')).toEqual({
      authorizationEndpoint: 'https://my.auth.example.com/oauth2/authorize',
      tokenEndpoint: 'https://my.auth.example.com/oauth2/token',
    })
  })
})

describe('PKCE', () => {
  it('matches the RFC 7636 appendix B vector', () => {
    expect(
      codeChallengeS256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
    ).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })

  it('builds an authorize URL with required parameters', () => {
    const url = new URL(
      buildAuthorizeUrl({
        authorizationEndpoint: 'https://a/oauth2/authorize',
        clientId: 'client1',
        redirectUri: 'http://localhost:1234/callback',
        scope: 'openid',
        state: 'st',
        codeChallenge: 'ch',
      }),
    )
    const p = url.searchParams
    expect(p.get('response_type')).toBe('code')
    expect(p.get('code_challenge_method')).toBe('S256')
    expect(p.get('client_id')).toBe('client1')
    expect(p.get('redirect_uri')).toBe('http://localhost:1234/callback')
    expect(p.get('state')).toBe('st')
    expect(p.get('scope')).toBe('openid')
    expect(p.get('code_challenge')).toBe('ch')
  })
})

describe('tokens', () => {
  it('summarizes only non-secret claims', () => {
    const token = fakeJwt({
      token_use: 'access',
      client_id: 'abc',
      exp: 123,
      username: 'someone@example.com',
      sub: 'secret-sub',
    })
    const summary = summarizeClaims(token)
    expect(summary).toEqual({ token_use: 'access', client_id: 'abc', exp: 123 })
    expect(JSON.stringify(summary)).not.toContain(token)
    expect(JSON.stringify(summary)).not.toContain('someone')
    expect(summarizeClaims('not-a-jwt')).toBeNull()
  })

  it('does not put the response body in token errors', () => {
    expect(() =>
      parseTokenResponse({
        error: 'invalid_grant',
        error_description: 'SECRET',
      }),
    ).toThrow(/invalid_grant/)
    try {
      parseTokenResponse({ error: 'bad error with SECRET' })
    } catch (e) {
      expect((e as Error).message).not.toContain('SECRET')
    }
    expect(parseTokenResponse({ access_token: 'a', id_token: 'i' })).toEqual({
      accessToken: 'a',
      idToken: 'i',
    })
  })

  it('scrubs secrets from text', () => {
    expect(scrub('x tok y tok', ['tok'])).toBe('x <redacted> y <redacted>')
  })
})
