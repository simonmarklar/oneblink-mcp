/**
 * Probe harness for the OneBlink raw API client (spec: oneblink-raw-api-client, Requirement 2).
 *
 * Usage (maintainer only, never run by automation against the live API):
 *   ONEBLINK_API_ORIGIN=https://auth-api.blinkmobile.com.au \
 *   PROBE_ACCESS_TOKEN=... PROBE_ID_TOKEN=... npm run probe -- 1 2
 *   npm run probe -- 6 --approve-writes
 *
 * Tokens are read from environment variables only and are never printed, logged or written.
 * Output is a Markdown fragment per probe: HTTP status, token type and conclusion.
 */
import { pathToFileURL } from 'node:url'

export type TokenType = 'access' | 'id' | 'app-client-access'

export interface ProbeResult {
  probe: number
  title: string
  request: string
  tokenType: string
  status: number | 'error'
  conclusion: string
}

export interface Env {
  [key: string]: string | undefined
}

export const APPROVAL_FLAG = '--approve-writes'
export const TOKEN_ENV: Record<TokenType, string> = {
  access: 'PROBE_ACCESS_TOKEN',
  id: 'PROBE_ID_TOKEN',
  'app-client-access': 'PROBE_APP_CLIENT_ACCESS_TOKEN',
}

export class ProbeError extends Error {}

/** Replace any occurrence of a secret value in text. */
export function redact(
  text: string,
  secrets: readonly (string | undefined)[],
): string {
  let out = text
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join('[redacted]')
  }
  return out
}

/** Format one probe as a Markdown fragment. Contains no token, secret or response content. */
export function formatProbeResult(
  result: ProbeResult,
  secrets: readonly (string | undefined)[] = [],
): string {
  const lines = [
    `### Probe ${result.probe}: ${result.title}`,
    '',
    `- Request: \`${result.request}\``,
    `- Token type: ${result.tokenType}`,
    `- HTTP status: ${result.status}`,
    `- Conclusion: ${result.conclusion}`,
    '',
  ]
  return redact(lines.join('\n'), secrets)
}

export function conclude(status: number | 'error'): string {
  if (status === 'error')
    return 'Request failed before a response was received.'
  if (status >= 200 && status < 300) return 'Accepted.'
  if (status === 401) return 'Rejected: token not accepted (401).'
  if (status === 403) return 'Rejected: forbidden (403).'
  return `Unexpected status ${status}.`
}

/** Probe 6 writes data. It refuses to run unless the approval flag is present. */
export function assertWriteApproved(args: readonly string[]): void {
  if (!args.includes(APPROVAL_FLAG)) {
    throw new ProbeError(
      `Probe 6 performs writes and requires the explicit approval flag ${APPROVAL_FLAG}. Refusing to run.`,
    )
  }
}

export function requireEnv(env: Env, name: string): string {
  const value = env[name]
  if (!value)
    throw new ProbeError(`Missing required environment variable ${name}.`)
  return value
}

export function parseApiOrigin(value: string): string {
  const url = new URL(value)
  if (
    url.protocol !== 'https:' ||
    (url.pathname !== '/' && url.pathname !== '')
  ) {
    throw new ProbeError(
      'ONEBLINK_API_ORIGIN must be an https origin with no path.',
    )
  }
  return url.origin
}

type Fetch = typeof fetch

interface Ctx {
  origin: string
  env: Env
  fetchImpl: Fetch
}

async function call(
  ctx: Ctx,
  probe: number,
  title: string,
  method: string,
  path: string,
  tokenType: TokenType,
  extra?: { body?: unknown; read?: (res: Response) => Promise<string> },
): Promise<ProbeResult> {
  const token = requireEnv(ctx.env, TOKEN_ENV[tokenType])
  const request = `${method} ${path.replace(/\?.*$/, '')}`
  let status: number | 'error'
  let note = ''
  try {
    const res = await ctx.fetchImpl(new URL(path, ctx.origin), {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(extra?.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: extra?.body ? JSON.stringify(extra.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    })
    status = res.status
    if (extra?.read && res.ok) note = await extra.read(res)
    else await res.body?.cancel()
  } catch {
    status = 'error'
  }
  return {
    probe,
    title,
    request,
    tokenType,
    status,
    conclusion: `${conclude(status)}${note ? ` ${note}` : ''}`,
  }
}

/** Read a response and report only whether the organisations list is empty, never content. */
async function describeList(res: Response): Promise<string> {
  const data: unknown = await res.json().catch(() => undefined)
  const items = Array.isArray(data)
    ? data
    : data &&
        typeof data === 'object' &&
        Array.isArray((data as { forms?: unknown }).forms)
      ? (data as { forms: unknown[] }).forms
      : undefined
  if (!items) return 'Response shape not recognised.'
  return items.length === 0 ? 'Result empty.' : 'Result non-empty.'
}

export async function runProbe(
  n: number,
  ctx: Ctx,
  args: readonly string[] = [],
): Promise<ProbeResult[]> {
  const out: ProbeResult[] = []
  const read = describeList
  switch (n) {
    case 1:
      for (const t of ['access', 'id'] as const) {
        out.push(
          await call(
            ctx,
            1,
            'Organisations with each token type',
            'GET',
            '/organisations',
            t,
          ),
        )
      }
      break
    case 2: {
      const envId = requireEnv(ctx.env, 'PROBE_FORMS_APP_ENVIRONMENT_ID')
      const path = `/v2/forms?formsAppEnvironmentId=${encodeURIComponent(envId)}&limit=1`
      for (const t of ['access', 'id'] as const) {
        out.push(
          await call(ctx, 2, 'Forms list with each token type', 'GET', path, t),
        )
      }
      break
    }
    case 3: {
      const formId = requireEnv(ctx.env, 'PROBE_FORM_ID')
      const submissionId = requireEnv(ctx.env, 'PROBE_SUBMISSION_ID')
      out.push(
        await call(
          ctx,
          3,
          'Submission metadata',
          'GET',
          `/form-submission-meta?formId=${encodeURIComponent(formId)}&limit=1`,
          'access',
        ),
        await call(
          ctx,
          3,
          'Submission data',
          'GET',
          `/storage/forms/${encodeURIComponent(formId)}/submissions/${encodeURIComponent(submissionId)}`,
          'access',
        ),
      )
      break
    }
    case 4:
      out.push(
        await call(
          ctx,
          4,
          'Organisations with the MCP server app client token',
          'GET',
          '/organisations',
          'app-client-access',
        ),
      )
      break
    case 5: {
      const other = requireEnv(
        ctx.env,
        'PROBE_OTHER_ORG_FORMS_APP_ENVIRONMENT_ID',
      )
      const r = await call(
        ctx,
        5,
        "Another organisation's forms (Scoping_Enforced check)",
        'GET',
        `/v2/forms?formsAppEnvironmentId=${encodeURIComponent(other)}&limit=1`,
        'access',
        { read },
      )
      const enforced =
        r.status === 403 ||
        (typeof r.status === 'number' &&
          r.status < 300 &&
          /empty/.test(r.conclusion))
      r.conclusion += enforced
        ? ' Scoping_Enforced = true (confirm manually).'
        : ' Scoping_Enforced = false unless the status is a rejection (confirm manually).'
      out.push(r)
      break
    }
    case 6:
      assertWriteApproved(args)
      out.push(...(await runProbe6(ctx)))
      break
    default:
      throw new ProbeError(`Unknown probe ${n}. Valid probes are 1 to 6.`)
  }
  return out
}

async function runProbe6(ctx: Ctx): Promise<ProbeResult[]> {
  const name = `TEST-probe-${Date.now()}`
  const baseBody = {
    name,
    description: 'Throwaway probe form',
    organisationId: requireEnv(ctx.env, 'PROBE_ORGANISATION_ID'),
    formsAppEnvironmentId: Number(
      requireEnv(ctx.env, 'PROBE_FORMS_APP_ENVIRONMENT_ID'),
    ),
    isAuthenticated: true,
    isMultiPage: true,
    elements: [],
    postSubmissionAction: 'FORMS_LIBRARY',
    submissionEvents: [],
    tags: [],
  }
  let formId: string | undefined
  const create = await call(
    ctx,
    6,
    'Create throwaway TEST- form',
    'POST',
    '/forms',
    'access',
    {
      body: baseBody,
      read: async (res) => {
        const data: unknown = await res.json().catch(() => undefined)
        const id = (data as { id?: unknown } | undefined)?.id
        if (typeof id === 'number' || typeof id === 'string')
          formId = String(id)
        return ''
      },
    },
  )
  const results = [create]
  if (formId) {
    results.push(
      await call(
        ctx,
        6,
        'Archive throwaway TEST- form',
        'PUT',
        `/forms/${encodeURIComponent(formId)}`,
        'access',
        { body: { ...baseBody, id: Number(formId), isArchived: true } },
      ),
    )
  } else if (create.status !== 'error' && create.status < 300) {
    create.conclusion +=
      ' Form id not found in response: archive the TEST- form manually.'
  }
  return results
}

export async function main(
  argv: readonly string[],
  env: Env,
  fetchImpl: Fetch = fetch,
): Promise<string> {
  const probes = argv.filter((a) => /^[1-6]$/.test(a)).map(Number)
  const unknown = argv.filter((a) => !/^[1-6]$/.test(a) && a !== APPROVAL_FLAG)
  if (unknown.length > 0 || probes.length === 0) {
    throw new ProbeError(`Usage: npm run probe -- <1-6>... [${APPROVAL_FLAG}]`)
  }
  const ctx: Ctx = {
    origin: parseApiOrigin(requireEnv(env, 'ONEBLINK_API_ORIGIN')),
    env,
    fetchImpl,
  }
  const secrets = Object.values(TOKEN_ENV).map((k) => env[k])
  const fragments: string[] = []
  for (const n of probes) {
    for (const r of await runProbe(n, ctx, argv))
      fragments.push(formatProbeResult(r, secrets))
  }
  return fragments.join('\n')
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2), process.env).then(
    (md) => console.log(md),
    (err: unknown) => {
      console.error(
        err instanceof ProbeError ? err.message : 'Probe harness failed.',
      )
      process.exitCode = 1
    },
  )
}
