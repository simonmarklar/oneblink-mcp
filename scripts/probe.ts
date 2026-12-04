/**
 * Probe harness for docs/research-sdk-to-raw-api.md section 7.
 *
 * Run by the maintainer, never by an automated job. Tokens come from
 * environment variables and are never printed, logged or written. The output
 * is a Markdown fragment per probe, to paste into docs/probe-report.md.
 *
 *   npm run probe            Probes 1 to 5 (read-only)
 *   npm run probe -- --probe=3
 *   npm run probe -- --approve-probe-6   Runs only Probe 6 (write, then archive)
 */
import { pathToFileURL } from 'node:url'

export const ENV = {
  apiOrigin: 'ONEBLINK_API_ORIGIN',
  accessToken: 'PROBE_ACCESS_TOKEN',
  idToken: 'PROBE_ID_TOKEN',
  appAccessToken: 'PROBE_APP_CLIENT_ACCESS_TOKEN',
  formsAppEnvironmentId: 'PROBE_FORMS_APP_ENVIRONMENT_ID',
  formId: 'PROBE_FORM_ID',
  submissionId: 'PROBE_SUBMISSION_ID',
  otherOrganisationId: 'PROBE_OTHER_ORGANISATION_ID',
  otherEnvironmentId: 'PROBE_OTHER_FORMS_APP_ENVIRONMENT_ID',
} as const

export const APPROVAL_FLAG = '--approve-probe-6'

export type TokenType =
  | 'access token'
  | 'ID token'
  | 'app client access token'
  | 'access token (write)'

export type ProbeResult = {
  probe: number
  title: string
  /** Method and path template only. No query values, IDs or tokens. */
  request: string
  tokenType: TokenType
  /** HTTP status, or `network error` when no response arrived. */
  status: number | 'network error'
  conclusion: string
}

/** Narrow set of values a fragment may contain. Response bodies are not part of it. */
export type Fragment = ProbeResult & { extra?: Record<string, string> }

export function conclusionFor(status: ProbeResult['status']): string {
  if (status === 'network error') {
    return 'Inconclusive: no response was received.'
  }
  if (status >= 200 && status < 300) return 'Accepted.'
  if (status === 401 || status === 403) return 'Rejected.'
  return 'Inconclusive: unexpected status.'
}

/**
 * Formats one probe as Markdown. Only the fields of `Fragment` are written.
 * Any literal value passed in `secrets` is also removed from every field, as a
 * second guard in case a token ends up in a field by mistake.
 */
export function formatFragment(
  fragment: Fragment,
  secrets: readonly string[] = [],
): string {
  const lines = [
    `### Probe ${fragment.probe}: ${fragment.title}`,
    '',
    `- Request: \`${fragment.request}\``,
    `- Token type: ${fragment.tokenType}`,
    `- HTTP status: ${fragment.status}`,
    `- Conclusion: ${fragment.conclusion}`,
  ]
  for (const [key, value] of Object.entries(fragment.extra ?? {})) {
    lines.push(`- ${key}: ${value}`)
  }
  let text = lines.join('\n')
  for (const secret of secrets) {
    if (secret.length > 0) text = text.split(secret).join('[redacted]')
  }
  return text
}

/** True when a list response holds no items. Content is inspected, never reported. */
export function isEmptyListBody(body: unknown): boolean {
  if (Array.isArray(body)) return body.length === 0
  if (body && typeof body === 'object') {
    const arrays = Object.values(body).filter(Array.isArray)
    if (arrays.length > 0) return arrays.every((a) => a.length === 0)
  }
  return false
}

export class ProbeApprovalError extends Error {}

export function assertProbe6Approved(argv: readonly string[]): void {
  if (!argv.includes(APPROVAL_FLAG)) {
    throw new ProbeApprovalError(
      `Probe 6 writes to the OneBlink API. Re-run with ${APPROVAL_FLAG} once the maintainer has approved it, and record the approval in docs/probe-report.md.`,
    )
  }
}

type Env = Record<string, string | undefined>

function requireEnv(env: Env, key: string): string {
  const value = env[key]?.trim()
  if (!value) throw new Error(`Missing required environment variable: ${key}`)
  return value
}

function originFrom(env: Env): string {
  const origin = requireEnv(env, ENV.apiOrigin)
  const url = new URL(origin)
  if (url.protocol !== 'https:' || url.origin !== origin) {
    throw new Error(`${ENV.apiOrigin} must be an https origin without a path`)
  }
  return origin
}

type Call = {
  method: 'GET' | 'POST' | 'PUT'
  /** Path template shown in the report. */
  template: string
  /** Concrete path and query used for the request. */
  url: string
  token: string
  body?: unknown
}

type Outcome = {
  status: ProbeResult['status']
  body: unknown
  /** Error name and code for a network error. Never the message, which can echo the URL. */
  detail?: string
}

function describeError(error: unknown): string {
  const name = error instanceof Error ? error.name : 'Error'
  const cause =
    error instanceof Error && error.cause && typeof error.cause === 'object'
      ? (error.cause as { code?: unknown }).code
      : undefined
  return typeof cause === 'string' ? `${name} (${cause})` : name
}

async function send(
  origin: string,
  call: Call,
  fetchImpl: typeof fetch,
): Promise<Outcome> {
  try {
    const response = await fetchImpl(new URL(call.url, origin), {
      method: call.method,
      headers: {
        Authorization: `Bearer ${call.token}`,
        Accept: 'application/json',
        ...(call.body === undefined
          ? {}
          : { 'Content-Type': 'application/json' }),
      },
      body: call.body === undefined ? undefined : JSON.stringify(call.body),
      signal: AbortSignal.timeout(15_000),
    })
    let body: unknown
    try {
      body = await response.json()
    } catch {
      body = undefined
    }
    return { status: response.status, body }
  } catch (error) {
    return {
      status: 'network error',
      body: undefined,
      detail: describeError(error),
    }
  }
}

function result(
  probe: number,
  title: string,
  call: Call,
  tokenType: TokenType,
  outcome: Outcome,
  extra?: Record<string, string>,
): Fragment {
  return {
    probe,
    title,
    request: `${call.method} ${call.template}`,
    tokenType,
    status: outcome.status,
    conclusion: conclusionFor(outcome.status),
    extra: outcome.detail ? { Error: outcome.detail, ...extra } : extra,
  }
}

function q(params: Record<string, string>): string {
  return new URLSearchParams(params).toString()
}

export async function runReadProbes(
  env: Env,
  only: number | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<Fragment[]> {
  const origin = originFrom(env)
  const out: Fragment[] = []
  const want = (n: number) => only === undefined || only === n
  const tokens: Array<[TokenType, string | undefined]> = [
    ['access token', env[ENV.accessToken]],
    ['ID token', env[ENV.idToken]],
  ]

  if (want(1)) {
    for (const [type, token] of tokens) {
      if (!token) continue
      const call: Call = {
        method: 'GET',
        template: '/organisations',
        url: '/organisations',
        token,
      }
      out.push(
        result(
          1,
          'Organisations',
          call,
          type,
          await send(origin, call, fetchImpl),
        ),
      )
    }
  }

  if (want(2)) {
    const envId = requireEnv(env, ENV.formsAppEnvironmentId)
    for (const [type, token] of tokens) {
      if (!token) continue
      const call: Call = {
        method: 'GET',
        template: '/v2/forms?formsAppEnvironmentId={id}&limit=1',
        url: `/v2/forms?${q({ formsAppEnvironmentId: envId, limit: '1' })}`,
        token,
      }
      out.push(
        result(
          2,
          'Forms list',
          call,
          type,
          await send(origin, call, fetchImpl),
        ),
      )
    }
  }

  if (want(3)) {
    const token = requireEnv(env, ENV.accessToken)
    const formId = requireEnv(env, ENV.formId)
    const meta: Call = {
      method: 'GET',
      template: '/form-submission-meta?formId={formId}&limit=1',
      url: `/form-submission-meta?${q({ formId, limit: '1' })}`,
      token,
    }
    out.push(
      result(
        3,
        'Submission metadata',
        meta,
        'access token',
        await send(origin, meta, fetchImpl),
      ),
    )
    const submissionId = requireEnv(env, ENV.submissionId)
    const data: Call = {
      method: 'GET',
      template: '/storage/forms/{formId}/submissions/{submissionId}',
      url: `/storage/forms/${encodeURIComponent(formId)}/submissions/${encodeURIComponent(submissionId)}`,
      token,
    }
    out.push(
      result(
        3,
        'Submission data',
        data,
        'access token',
        await send(origin, data, fetchImpl),
      ),
    )
  }

  if (want(4)) {
    const token = requireEnv(env, ENV.appAccessToken)
    const orgs: Call = {
      method: 'GET',
      template: '/organisations',
      url: '/organisations',
      token,
    }
    out.push(
      result(
        4,
        "Token from this server's own app client: organisations",
        orgs,
        'app client access token',
        await send(origin, orgs, fetchImpl),
      ),
    )
    const envId = env[ENV.formsAppEnvironmentId]?.trim()
    if (envId) {
      const forms: Call = {
        method: 'GET',
        template: '/v2/forms?formsAppEnvironmentId={id}&limit=1',
        url: `/v2/forms?${q({ formsAppEnvironmentId: envId, limit: '1' })}`,
        token,
      }
      out.push(
        result(
          4,
          "Token from this server's own app client: forms",
          forms,
          'app client access token',
          await send(origin, forms, fetchImpl),
        ),
      )
    }
  }

  if (want(5)) {
    const token = requireEnv(env, ENV.accessToken)
    const otherOrg = env[ENV.otherOrganisationId]?.trim()
    const otherEnv = env[ENV.otherEnvironmentId]?.trim()
    if (!otherOrg && !otherEnv) {
      throw new Error(
        `Probe 5 needs ${ENV.otherOrganisationId} or ${ENV.otherEnvironmentId}`,
      )
    }
    const params: Record<string, string> = { limit: '1' }
    if (otherOrg) params.organisationId = otherOrg
    if (otherEnv) params.formsAppEnvironmentId = otherEnv
    const call: Call = {
      method: 'GET',
      template:
        '/v2/forms?organisationId={otherOrganisationId}&formsAppEnvironmentId={otherEnvironmentId}&limit=1',
      url: `/v2/forms?${q(params)}`,
      token,
    }
    const outcome = await send(origin, call, fetchImpl)
    let scoping = 'unknown'
    if (outcome.status === 401 || outcome.status === 403) scoping = 'true'
    else if (typeof outcome.status === 'number' && outcome.status < 300) {
      scoping = isEmptyListBody(outcome.body) ? 'true' : 'false'
    }
    const fragment = result(
      5,
      "Another organisation's forms",
      call,
      'access token',
      outcome,
      { Scoping_Enforced: scoping },
    )
    fragment.conclusion =
      scoping === 'true'
        ? 'The API refused or returned nothing for another organisation.'
        : scoping === 'false'
          ? 'The API returned data for another organisation. Server-side filtering is required (task 11).'
          : 'Inconclusive.'
    out.push(fragment)
  }

  return out
}

/**
 * Probe 6: creates a throwaway `TEST-` form, updates it, then archives it.
 * Never sends DELETE. Refuses to run without the approval flag.
 */
export async function runWriteProbe(
  env: Env,
  argv: readonly string[],
  fetchImpl: typeof fetch = fetch,
): Promise<Fragment[]> {
  assertProbe6Approved(argv)
  const origin = originFrom(env)
  const token = requireEnv(env, ENV.accessToken)
  const envId = Number(requireEnv(env, ENV.formsAppEnvironmentId))
  if (!Number.isInteger(envId)) {
    throw new Error(`${ENV.formsAppEnvironmentId} must be an integer`)
  }
  const name = `TEST-probe-${Date.now()}`
  const definition = {
    name,
    description: 'Throwaway form created by the probe harness.',
    formsAppEnvironmentId: envId,
    isAuthenticated: true,
    isMultiPage: false,
    elements: [],
    submissionEvents: [],
    tags: [],
  }
  const out: Fragment[] = []

  const create: Call = {
    method: 'POST',
    template: '/forms',
    url: '/forms',
    token,
    body: definition,
  }
  const created = await send(origin, create, fetchImpl)
  out.push(
    result(
      6,
      'Write: create throwaway form',
      create,
      'access token (write)',
      created,
    ),
  )
  const id =
    created.body &&
    typeof created.body === 'object' &&
    'id' in created.body &&
    (typeof created.body.id === 'number' || typeof created.body.id === 'string')
      ? String(created.body.id)
      : undefined
  if (!id) {
    out[0] = {
      ...out[0]!,
      extra: { 'Archive record': 'No form was created, nothing to archive.' },
    }
    return out
  }

  const update: Call = {
    method: 'PUT',
    template: '/forms/{id}',
    url: `/forms/${encodeURIComponent(id)}`,
    token,
    body: { ...definition, id: Number(id), description: 'Updated by probe.' },
  }
  out.push(
    result(
      6,
      'Write: update throwaway form',
      update,
      'access token (write)',
      await send(origin, update, fetchImpl),
    ),
  )

  // The archive call is an assumption (`isArchived` on PUT). The outcome is
  // reported, and the form ID is printed so a failed archive can be done by hand.
  const archive: Call = {
    method: 'PUT',
    template: '/forms/{id} (isArchived)',
    url: update.url,
    token,
    body: { ...definition, id: Number(id), isArchived: true },
  }
  const archived = await send(origin, archive, fetchImpl)
  const ok = typeof archived.status === 'number' && archived.status < 300
  out.push(
    result(
      6,
      'Write: archive throwaway form',
      archive,
      'access token (write)',
      archived,
      {
        'Archive record': ok
          ? `Archived form ${id} (${name}).`
          : `Archive failed. Archive form ${id} (${name}) by hand.`,
      },
    ),
  )
  return out
}

function parseOnly(argv: readonly string[]): number | undefined {
  const arg = argv.find((a) => a.startsWith('--probe='))
  if (!arg) return undefined
  const n = Number(arg.slice('--probe='.length))
  if (!Number.isInteger(n) || n < 1 || n > 5) {
    throw new Error('--probe must be a number from 1 to 5')
  }
  return n
}

export async function main(
  argv: readonly string[] = process.argv.slice(2),
  env: Env = process.env,
): Promise<void> {
  const secrets = [
    env[ENV.accessToken],
    env[ENV.idToken],
    env[ENV.appAccessToken],
  ].filter((v): v is string => !!v)
  const fragments: Fragment[] = []
  if (argv.includes(APPROVAL_FLAG)) {
    fragments.push(...(await runWriteProbe(env, argv)))
  } else {
    fragments.push(...(await runReadProbes(env, parseOnly(argv))))
  }
  console.log(fragments.map((f) => formatFragment(f, secrets)).join('\n\n'))
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Probe failed')
    process.exitCode = 1
  })
}
