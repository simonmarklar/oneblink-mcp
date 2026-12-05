/**
 * Pure helpers for probe setup and Cognito login. No I/O, no network.
 * Nothing here returns or logs a raw token.
 */
import { createHash, randomBytes } from 'node:crypto'
import { issuerUrl } from '../src/config.js'

export const ENV_FILE_NAME = '.env.probe'

export const ENV_FILE_HEADER =
  'Probe settings written by `npm run probe:setup`. This file holds NO tokens or secrets, only identifiers.'

// ---------------------------------------------------------------- .env files

/** Parses dotenv style text. Handles CRLF, comments, `export`, and quotes. */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(
      line,
    )
    if (!match) continue
    const key = match[1] as string
    const rest = (match[2] as string).trim()
    if (rest.startsWith('"')) {
      const end = findClosingQuote(rest)
      const inner = end === -1 ? rest.slice(1) : rest.slice(1, end)
      out[key] = inner.replace(/\\(["\\nr])/g, (_, c: string) =>
        c === 'n' ? '\n' : c === 'r' ? '\r' : c,
      )
    } else if (rest.startsWith("'")) {
      const end = rest.indexOf("'", 1)
      out[key] = end === -1 ? rest.slice(1) : rest.slice(1, end)
    } else {
      out[key] = rest.replace(/\s+#.*$/, '')
    }
  }
  return out
}

function findClosingQuote(text: string): number {
  for (let i = 1; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '"') return i
  }
  return -1
}

/** Refuses any key that looks like it holds a token or secret. */
export function serializeEnvFile(
  values: Record<string, string | undefined>,
  header: string = ENV_FILE_HEADER,
  eol = '\n',
): string {
  const lines = [`# ${header}`]
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === '') continue
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      throw new Error(`Invalid environment variable name: ${key}`)
    }
    if (/TOKEN|SECRET|PASSWORD/i.test(key)) {
      throw new Error(`Refusing to write secret-looking key ${key}`)
    }
    lines.push(`${key}=${quoteEnvValue(value)}`)
  }
  return lines.join(eol) + eol
}

function quoteEnvValue(value: string): string {
  if (/^[A-Za-z0-9_\-.:/@,]+$/.test(value)) return value
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
  return `"${escaped}"`
}

// ------------------------------------------------------- cdk.json and AWS CLI

export interface CdkContext {
  userPoolId: string | undefined
  allowedClientIds: string[]
}

export function readCdkContext(cdkJson: unknown): CdkContext {
  const context =
    (cdkJson as { context?: Record<string, unknown> } | null)?.context ?? {}
  const userPoolId =
    typeof context.userPoolId === 'string' && context.userPoolId.trim() !== ''
      ? context.userPoolId.trim()
      : undefined
  const ids =
    typeof context.allowedClientIds === 'string' ? context.allowedClientIds : ''
  return {
    userPoolId,
    allowedClientIds: ids
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id !== ''),
  }
}

export interface StackOutputs {
  functionUrl?: string
  mcpServerUrl?: string
}

/** Parses `aws cloudformation describe-stacks --output json`. */
export function parseStackOutputs(describeStacks: unknown): StackOutputs {
  const stacks = (describeStacks as { Stacks?: unknown } | null)?.Stacks
  const outputs = Array.isArray(stacks)
    ? ((stacks[0] as { Outputs?: unknown } | undefined)?.Outputs ?? [])
    : []
  const result: StackOutputs = {}
  if (!Array.isArray(outputs)) return result
  for (const item of outputs) {
    const { OutputKey, OutputValue } = item as {
      OutputKey?: unknown
      OutputValue?: unknown
    }
    if (typeof OutputValue !== 'string') continue
    if (OutputKey === 'FunctionUrl') result.functionUrl = OutputValue
    if (OutputKey === 'McpServerUrl') result.mcpServerUrl = OutputValue
  }
  return result
}

// ------------------------------------------------------------------- Cognito

export function regionOf(userPoolId: string): string {
  const region = userPoolId.split('_')[0]
  if (!region || !/^[a-z]{2}(?:-[a-z]+)+-\d$/.test(region)) {
    throw new Error(`Invalid user pool ID: ${userPoolId}`)
  }
  return region
}

export function issuerFor(userPoolId: string): string {
  return issuerUrl({ userPoolId, region: regionOf(userPoolId) })
}

export function discoveryUrl(userPoolId: string): string {
  return `${issuerFor(userPoolId)}/.well-known/openid-configuration`
}

export interface OAuthEndpoints {
  authorizationEndpoint: string
  tokenEndpoint: string
  issuer?: string
}

/**
 * Reads the OIDC discovery document. Cognito discovery may omit
 * authorization_endpoint; then the pool's hosted domain is required.
 */
export function parseDiscovery(
  doc: unknown,
  cognitoDomain?: string,
): OAuthEndpoints {
  const d = (doc ?? {}) as Record<string, unknown>
  const str = (v: unknown): string | undefined =>
    typeof v === 'string' && v !== '' ? v : undefined
  let authorizationEndpoint = str(d.authorization_endpoint)
  let tokenEndpoint = str(d.token_endpoint)
  if (!authorizationEndpoint || !tokenEndpoint) {
    if (!cognitoDomain) {
      throw new Error(
        'Discovery document has no authorization_endpoint. Set PROBE_COGNITO_DOMAIN to the pool hosted domain (for example https://my-domain.auth.ap-southeast-2.amazoncognito.com).',
      )
    }
    const base = cognitoDomain.replace(/\/+$/, '')
    const withScheme = /^https?:\/\//.test(base) ? base : `https://${base}`
    authorizationEndpoint ??= `${withScheme}/oauth2/authorize`
    tokenEndpoint ??= `${withScheme}/oauth2/token`
  }
  const issuer = str(d.issuer)
  return {
    authorizationEndpoint,
    tokenEndpoint,
    ...(issuer ? { issuer } : {}),
  }
}

// ---------------------------------------------------------------------- PKCE

function base64Url(buffer: Buffer): string {
  return buffer.toString('base64url')
}

export function generateCodeVerifier(): string {
  return base64Url(randomBytes(48))
}

export function codeChallengeS256(verifier: string): string {
  return base64Url(createHash('sha256').update(verifier, 'ascii').digest())
}

export function generateState(): string {
  return base64Url(randomBytes(24))
}

export interface AuthorizeParams {
  authorizationEndpoint: string
  clientId: string
  redirectUri: string
  scope: string
  state: string
  codeChallenge: string
}

export function buildAuthorizeUrl(p: AuthorizeParams): string {
  const url = new URL(p.authorizationEndpoint)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', p.clientId)
  url.searchParams.set('redirect_uri', p.redirectUri)
  url.searchParams.set('scope', p.scope)
  url.searchParams.set('state', p.state)
  url.searchParams.set('code_challenge', p.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  return url.toString()
}

export interface TokenSet {
  accessToken: string
  idToken?: string
}

/**
 * Extracts tokens from a token endpoint JSON body. Error messages contain only
 * the OAuth error code (restricted to a safe character set), never the body.
 */
export function parseTokenResponse(body: unknown): TokenSet {
  const b = (body ?? {}) as Record<string, unknown>
  if (typeof b.access_token !== 'string' || b.access_token === '') {
    const code =
      typeof b.error === 'string' && /^[a-z_]{1,40}$/.test(b.error)
        ? b.error
        : 'unknown_error'
    throw new Error(`Token endpoint did not return an access token (${code})`)
  }
  return {
    accessToken: b.access_token,
    ...(typeof b.id_token === 'string' && b.id_token !== ''
      ? { idToken: b.id_token }
      : {}),
  }
}

// -------------------------------------------------------------- claims summary

export interface ClaimsSummary {
  token_use?: string
  client_id?: string
  aud?: string
  iss?: string
  exp?: number
  'cognito:groups'?: string[]
}

/** Returns only non-secret claims. Never returns or embeds the raw token. */
export function summarizeClaims(token: string): ClaimsSummary | null {
  const parts = token.split('.')
  if (parts.length !== 3 || !parts[1]) return null
  let payload: unknown
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (typeof payload !== 'object' || payload === null) return null
  const c = payload as Record<string, unknown>
  const out: ClaimsSummary = {}
  if (typeof c.token_use === 'string') out.token_use = c.token_use
  if (typeof c.client_id === 'string') out.client_id = c.client_id
  if (typeof c.aud === 'string') out.aud = c.aud
  if (typeof c.iss === 'string') out.iss = c.iss
  if (typeof c.exp === 'number') out.exp = c.exp
  const groups = c['cognito:groups']
  if (Array.isArray(groups)) {
    out['cognito:groups'] = groups.filter(
      (g): g is string => typeof g === 'string',
    )
  }
  return out
}

export function formatClaimsSummary(label: string, token: string): string {
  const s = summarizeClaims(token)
  if (!s) return `${label}: not a readable JWT`
  const exp = s.exp === undefined ? '?' : new Date(s.exp * 1000).toISOString()
  return `${label}: token_use=${s.token_use ?? '?'} client_id=${s.client_id ?? '?'} aud=${s.aud ?? '?'} exp=${exp}`
}

/** Replaces every occurrence of each secret in text. */
export function scrub(text: string, secrets: readonly string[]): string {
  let out = text
  for (const secret of secrets) {
    if (secret.length > 0) out = out.split(secret).join('<redacted>')
  }
  return out
}
