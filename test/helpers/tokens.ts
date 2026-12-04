import { createSign, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { CognitoJwtVerifier } from 'aws-jwt-verify'
import type { Jwks } from 'aws-jwt-verify/jwk'
import type { Config } from '../../src/config.js'
import { issuerUrl } from '../../src/config.js'

export const TEST_CONFIG: Config = {
  userPoolId: 'ap-southeast-2_TestPool1',
  region: 'ap-southeast-2',
  allowedClientIds: ['allowedclient1234567890'],
  scopes: ['openid'],
  allowedOrigins: [],
}

const KID = 'test-key-1'

export type TestKeys = { privateKey: KeyObject; jwks: Jwks }

export function createKeys(kid = KID): TestKeys {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  })
  const jwk = publicKey.export({ format: 'jwk' })
  return {
    privateKey,
    jwks: {
      keys: [{ ...jwk, kid, alg: 'RS256', use: 'sig' } as Jwks['keys'][number]],
    },
  }
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url')
}

export function signToken(
  keys: TestKeys,
  claims: Record<string, unknown>,
  kid = KID,
): string {
  const header = base64url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }))
  const payload = base64url(JSON.stringify(claims))
  const signer = createSign('RSA-SHA256')
  signer.update(`${header}.${payload}`)
  const signature = signer.sign(keys.privateKey)
  return `${header}.${payload}.${base64url(signature)}`
}

export function validClaims(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000)
  return {
    sub: 'user-sub-1',
    iss: issuerUrl(TEST_CONFIG),
    client_id: TEST_CONFIG.allowedClientIds[0],
    token_use: 'access',
    scope: 'openid email',
    username: 'jane',
    iat: now - 10,
    exp: now + 3600,
    jti: 'jti-1',
    ...overrides,
  }
}

/** A real verifier whose key cache is pre-loaded, so no network is used. */
export function createTestVerifier(
  keys: TestKeys,
  config: Config = TEST_CONFIG,
) {
  const verifier = CognitoJwtVerifier.create({
    userPoolId: config.userPoolId,
    tokenUse: 'access',
    clientId: config.allowedClientIds,
  })
  verifier.cacheJwks(keys.jwks)
  return verifier
}
