import { CognitoJwtVerifier } from 'aws-jwt-verify'
import type { Config } from './config.js'

/** The verified identity of the caller. Never log `token`. */
export type AuthContext = {
  token: string
  sub: string
  username: string
  clientId: string
  scopes: string[]
  expiresAt: number
}

export type TokenVerifier = {
  verify(token: string): Promise<Record<string, unknown>>
}

export type AuthResult =
  | { ok: true; auth: AuthContext }
  | {
      ok: false
      status: 401 | 403
      error?: 'invalid_token' | 'insufficient_scope'
    }

export function createTokenVerifier(config: Config): TokenVerifier {
  return CognitoJwtVerifier.create({
    userPoolId: config.userPoolId,
    tokenUse: 'access',
    clientId: config.allowedClientIds,
  })
}

const BEARER_PATTERN = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/i

export function extractBearerToken(
  authorizationHeader: string | null,
): string | undefined {
  if (!authorizationHeader) return undefined
  return BEARER_PATTERN.exec(authorizationHeader)?.[1]
}

function stringClaim(payload: Record<string, unknown>, name: string) {
  const value = payload[name]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * Verifies an `Authorization` header value. Checks signature, issuer,
 * expiry, `token_use=access` and the app client allow-list (all inside the
 * verifier), then checks that every required scope is present.
 */
export async function authenticate(
  authorizationHeader: string | null,
  verifier: TokenVerifier,
  config: Pick<Config, 'scopes'>,
): Promise<AuthResult> {
  if (!authorizationHeader) {
    return { ok: false, status: 401 }
  }
  const token = extractBearerToken(authorizationHeader)
  if (!token) {
    return { ok: false, status: 401, error: 'invalid_token' }
  }

  let payload: Record<string, unknown>
  try {
    payload = await verifier.verify(token)
  } catch {
    return { ok: false, status: 401, error: 'invalid_token' }
  }

  const sub = stringClaim(payload, 'sub')
  const clientId = stringClaim(payload, 'client_id')
  const exp = payload.exp
  if (!sub || !clientId || typeof exp !== 'number') {
    return { ok: false, status: 401, error: 'invalid_token' }
  }

  const scopes = (stringClaim(payload, 'scope') ?? '')
    .split(' ')
    .filter((scope) => scope.length > 0)
  if (!config.scopes.every((required) => scopes.includes(required))) {
    return { ok: false, status: 403, error: 'insufficient_scope' }
  }

  return {
    ok: true,
    auth: {
      token,
      sub,
      username: stringClaim(payload, 'username') ?? sub,
      clientId,
      scopes,
      expiresAt: exp,
    },
  }
}

/** Builds the RFC 6750 / RFC 9728 challenge sent with 401 and 403 responses. */
export function buildChallenge(options: {
  resourceMetadataUrl: string
  scopes: string[]
  error?: 'invalid_token' | 'insufficient_scope'
}): string {
  const parts = ['Bearer']
  const params: string[] = []
  if (options.error) params.push(`error="${options.error}"`)
  params.push(`resource_metadata="${options.resourceMetadataUrl}"`)
  params.push(`scope="${options.scopes.join(' ')}"`)
  parts.push(params.join(', '))
  return parts.join(' ')
}
