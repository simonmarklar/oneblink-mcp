export type Config = {
  /** Cognito user pool ID, for example `ap-southeast-2_AbCdEfGhI`. */
  userPoolId: string
  /** AWS region of the user pool. Derived from `userPoolId`. */
  region: string
  /** App client IDs whose access tokens are accepted. */
  allowedClientIds: string[]
  /** Scopes that must be present on an access token. Also advertised to clients. */
  scopes: string[]
  /** Browser origins allowed to call the server. Requests with any other `Origin` are rejected. */
  allowedOrigins: string[]
}

const USER_POOL_ID_PATTERN = /^([a-z]{2}(?:-[a-z]+)+-\d)_[A-Za-z0-9]+$/
const CLIENT_ID_PATTERN = /^[A-Za-z0-9]{10,}$/
const SCOPE_PATTERN = /^[\x21\x23-\x5b\x5d-\x7e]+$/

export const ENV_KEYS = {
  userPoolId: 'USER_POOL_ID',
  allowedClientIds: 'ALLOWED_CLIENT_IDS',
  scopes: 'REQUIRED_SCOPES',
  allowedOrigins: 'ALLOWED_ORIGINS',
} as const

function splitList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

function requireValue(
  env: Record<string, string | undefined>,
  key: string,
): string {
  const value = env[key]?.trim()
  if (!value) {
    throw new Error(`Missing required configuration: ${key}`)
  }
  return value
}

function parseOrigin(origin: string): string {
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    throw new Error(`${ENV_KEYS.allowedOrigins} contains an invalid origin`)
  }
  if (url.origin !== origin || url.protocol !== 'https:') {
    throw new Error(
      `${ENV_KEYS.allowedOrigins} must contain https origins without a path`,
    )
  }
  return origin
}

/**
 * Reads and validates configuration. Throws on the first problem so the
 * Lambda fails at start-up instead of serving requests with bad settings.
 */
export function loadConfig(
  env: Record<string, string | undefined> = process.env,
): Config {
  const userPoolId = requireValue(env, ENV_KEYS.userPoolId)
  const poolMatch = USER_POOL_ID_PATTERN.exec(userPoolId)
  if (!poolMatch?.[1]) {
    throw new Error(`${ENV_KEYS.userPoolId} is not a valid user pool ID`)
  }

  const allowedClientIds = splitList(
    requireValue(env, ENV_KEYS.allowedClientIds),
  )
  if (allowedClientIds.length === 0) {
    throw new Error(`${ENV_KEYS.allowedClientIds} must list at least one ID`)
  }
  if (!allowedClientIds.every((id) => CLIENT_ID_PATTERN.test(id))) {
    throw new Error(
      `${ENV_KEYS.allowedClientIds} contains an invalid client ID`,
    )
  }

  const scopeList = splitList(env[ENV_KEYS.scopes])
  const scopes = scopeList.length > 0 ? scopeList : ['openid']
  if (!scopes.every((scope) => SCOPE_PATTERN.test(scope))) {
    throw new Error(`${ENV_KEYS.scopes} contains an invalid scope`)
  }

  const allowedOrigins = splitList(env[ENV_KEYS.allowedOrigins]).map(
    parseOrigin,
  )

  return {
    userPoolId,
    region: poolMatch[1],
    allowedClientIds,
    scopes,
    allowedOrigins,
  }
}

export function issuerUrl(config: Pick<Config, 'userPoolId' | 'region'>) {
  return `https://cognito-idp.${config.region}.amazonaws.com/${config.userPoolId}`
}
