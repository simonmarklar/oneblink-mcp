import { timingSafeEqual } from 'node:crypto'
import type { TokenVerifier } from './auth.js'

export const MIN_LOCAL_TOKEN_LENGTH = 16

/**
 * Local development only. Accepts one shared secret instead of a Cognito
 * access token. Never used by the Lambda.
 */
export function createStaticTokenVerifier(
  secret: string,
  scopes: string[],
): TokenVerifier {
  if (secret.length < MIN_LOCAL_TOKEN_LENGTH) {
    throw new Error(
      `LOCAL_MCP_TOKEN must be at least ${MIN_LOCAL_TOKEN_LENGTH} characters`,
    )
  }
  const expected = Buffer.from(secret)
  return {
    verify(token) {
      const actual = Buffer.from(token)
      if (
        actual.length !== expected.length ||
        !timingSafeEqual(actual, expected)
      ) {
        return Promise.reject(new Error('invalid token'))
      }
      return Promise.resolve({
        sub: 'local-dev-user',
        username: 'local-dev-user',
        client_id: 'local-dev-client',
        scope: scopes.join(' '),
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    },
  }
}
