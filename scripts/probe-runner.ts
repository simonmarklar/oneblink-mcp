/**
 * Probe logic for docs/research-sdk-to-raw-api.md section 7. Takes an explicit
 * config so it can be driven by `probe.ts` (env vars) or `probe-all.ts`
 * (automated login). Token values are only used as bearer credentials and are
 * never printed.
 */
import {
  assertWriteApproved,
  describeStatus,
  isAccepted,
  type ProbeResult,
  type TokenType,
} from './probe-lib.js'

export interface ProbeConfig {
  /** https origin of the OneBlink API. */
  apiOrigin: string
  tokens: Partial<Record<TokenType, string>>
  environmentId?: string | undefined
  formId?: string | undefined
  submissionId?: string | undefined
  otherOrgId?: string | undefined
  otherEnvironmentId?: string | undefined
  /** Command line arguments, checked for the Probe 6 approval flag. */
  argv: readonly string[]
  fetch?: typeof fetch
}

export const DEFAULT_PROBES = [1, 2, 3, 4, 5] as const

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

export function parseApiOrigin(value: string | undefined): string {
  const url = new URL(required(value, 'ONEBLINK_API_ORIGIN'))
  if (url.protocol !== 'https:' || url.pathname !== '/') {
    throw new Error('ONEBLINK_API_ORIGIN must be an https origin with no path')
  }
  return url.origin
}

/** Reads the documented PROBE_* environment variables. */
export function configFromEnv(
  env: Record<string, string | undefined>,
  argv: readonly string[],
): ProbeConfig {
  const tokens: Partial<Record<TokenType, string>> = {}
  if (env.PROBE_ACCESS_TOKEN) tokens.access = env.PROBE_ACCESS_TOKEN
  if (env.PROBE_ID_TOKEN) tokens.id = env.PROBE_ID_TOKEN
  if (env.PROBE_APP_ACCESS_TOKEN) {
    tokens['app-client access'] = env.PROBE_APP_ACCESS_TOKEN
  }
  return {
    apiOrigin: parseApiOrigin(env.ONEBLINK_API_ORIGIN),
    tokens,
    environmentId: env.PROBE_ENVIRONMENT_ID,
    formId: env.PROBE_FORM_ID,
    submissionId: env.PROBE_SUBMISSION_ID,
    otherOrgId: env.PROBE_OTHER_ORG_ID,
    otherEnvironmentId: env.PROBE_OTHER_ENVIRONMENT_ID,
    argv,
  }
}

export function secretsOf(config: ProbeConfig): string[] {
  return Object.values(config.tokens).filter(
    (t): t is string => typeof t === 'string' && t.length > 0,
  )
}

function q(params: Record<string, string>): string {
  return new URLSearchParams(params).toString()
}

/** Identifiers are not secret but are omitted to keep the report portable. */
function redactPath(path: string): string {
  return path
    .replace(/=[^&]+/g, '=<value>')
    .replace(/\/(forms|submissions)\/[^/?]+/g, '/$1/<id>')
}

async function call(
  config: ProbeConfig,
  method: string,
  path: string,
  tokenType: TokenType,
  body?: unknown,
): Promise<number | null> {
  const token = config.tokens[tokenType]
  if (!token) throw new Error(`No token supplied for token type "${tokenType}"`)
  const doFetch = config.fetch ?? fetch
  try {
    const response = await doFetch(new URL(path, config.apiOrigin), {
      method,
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    // Discard the body: it may contain submission content.
    await response.body?.cancel()
    return response.status
  } catch {
    return null
  }
}

async function probeGet(
  config: ProbeConfig,
  probe: number,
  title: string,
  path: string,
  tokenType: TokenType,
): Promise<ProbeResult> {
  const status = await call(config, 'GET', path, tokenType)
  return {
    probe,
    title,
    request: `GET ${redactPath(path)}`,
    tokenType,
    status,
    conclusion: describeStatus(status),
  }
}

async function probe1(config: ProbeConfig): Promise<ProbeResult[]> {
  return [
    await probeGet(config, 1, 'Organisations', '/organisations', 'access'),
    await probeGet(config, 1, 'Organisations', '/organisations', 'id'),
  ]
}

async function probe2(config: ProbeConfig): Promise<ProbeResult[]> {
  const path = `/v2/forms?${q({
    formsAppEnvironmentId: required(
      config.environmentId,
      'PROBE_ENVIRONMENT_ID',
    ),
    limit: '1',
  })}`
  return [
    await probeGet(config, 2, 'Forms list', path, 'access'),
    await probeGet(config, 2, 'Forms list', path, 'id'),
  ]
}

async function probe3(config: ProbeConfig): Promise<ProbeResult[]> {
  const formId = required(config.formId, 'PROBE_FORM_ID')
  const submissionId = required(config.submissionId, 'PROBE_SUBMISSION_ID')
  return [
    await probeGet(
      config,
      3,
      'Submission metadata',
      `/form-submission-meta?${q({ formId, limit: '1' })}`,
      'access',
    ),
    await probeGet(
      config,
      3,
      'Submission data',
      `/storage/forms/${encodeURIComponent(formId)}/submissions/${encodeURIComponent(submissionId)}`,
      'access',
    ),
  ]
}

async function probe4(config: ProbeConfig): Promise<ProbeResult[]> {
  const results = [
    await probeGet(
      config,
      4,
      'Organisations',
      '/organisations',
      'app-client access',
    ),
  ]
  if (config.environmentId) {
    results.push(
      await probeGet(
        config,
        4,
        'Forms list',
        `/v2/forms?${q({ formsAppEnvironmentId: config.environmentId, limit: '1' })}`,
        'app-client access',
      ),
    )
  }
  return results
}

async function probe5(config: ProbeConfig): Promise<ProbeResult[]> {
  const params: Record<string, string> = { limit: '1' }
  if (config.otherOrgId) params.organisationId = config.otherOrgId
  if (config.otherEnvironmentId) {
    params.formsAppEnvironmentId = config.otherEnvironmentId
  }
  if (!params.organisationId && !params.formsAppEnvironmentId) {
    throw new Error(
      'Set PROBE_OTHER_ORG_ID or PROBE_OTHER_ENVIRONMENT_ID for probe 5',
    )
  }
  const status = await call(config, 'GET', `/v2/forms?${q(params)}`, 'access')
  let conclusion = describeStatus(status)
  if (status === 403) conclusion += ' Scoping_Enforced = true'
  else if (isAccepted(status)) {
    conclusion +=
      ' Check manually whether the result was empty. Non-empty means Scoping_Enforced = false.'
  }
  return [
    {
      probe: 5,
      title: "Another organisation's forms",
      request: 'GET /v2/forms?<other organisation or environment>&limit=1',
      tokenType: 'access',
      status,
      conclusion,
    },
  ]
}

/**
 * Writes a throwaway TEST- form then archives it. The archive request shape
 * (PUT with isArchived) is an assumption to confirm during the run.
 */
async function probe6(config: ProbeConfig): Promise<ProbeResult[]> {
  assertWriteApproved(config.argv)
  const name = `TEST-probe-${Date.now()}`
  const environmentId = required(config.environmentId, 'PROBE_ENVIRONMENT_ID')
  const token = config.tokens.access
  if (!token) throw new Error('No token supplied for token type "access"')
  const form = {
    name,
    description: 'Throwaway form created by the probe harness',
    formsAppEnvironmentId: Number(environmentId),
    isAuthenticated: true,
    isMultiPage: true,
    elements: [],
    postSubmissionAction: 'FORMS_LIBRARY',
    submissionEvents: [],
    tags: [],
  }
  const doFetch = config.fetch ?? fetch
  let createStatus: number | null = null
  let formId: number | undefined
  try {
    const response = await doFetch(new URL('/forms', config.apiOrigin), {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(form),
    })
    createStatus = response.status
    if (isAccepted(createStatus)) {
      const json: unknown = await response.json()
      const id = (json as { id?: unknown }).id
      if (typeof id === 'number') formId = id
    } else {
      await response.body?.cancel()
    }
  } catch {
    createStatus = createStatus ?? null
  }
  const results: ProbeResult[] = [
    {
      probe: 6,
      title: 'Create throwaway form',
      request: 'POST /forms',
      tokenType: 'access',
      status: createStatus,
      conclusion: describeStatus(createStatus),
    },
  ]
  if (formId !== undefined) {
    const archiveStatus = await call(
      config,
      'PUT',
      `/forms/${encodeURIComponent(String(formId))}`,
      'access',
      { ...form, id: formId, isArchived: true },
    )
    results.push({
      probe: 6,
      title: 'Archive throwaway form',
      request: 'PUT /forms/<id>',
      tokenType: 'access',
      status: archiveStatus,
      conclusion: isAccepted(archiveStatus)
        ? `archived ${name}`
        : `ARCHIVE FAILED for ${name}. Archive it manually in the Console.`,
    })
  } else if (isAccepted(createStatus)) {
    results.push({
      probe: 6,
      title: 'Archive throwaway form',
      request: 'PUT /forms/<id>',
      tokenType: 'access',
      status: null,
      conclusion: `Form ${name} was created but its ID could not be read. Archive it manually in the Console.`,
    })
  }
  return results
}

const PROBES: Record<number, (config: ProbeConfig) => Promise<ProbeResult[]>> =
  {
    1: probe1,
    2: probe2,
    3: probe3,
    4: probe4,
    5: probe5,
    6: probe6,
  }

export async function runProbe(
  n: number,
  config: ProbeConfig,
): Promise<ProbeResult[]> {
  const probe = PROBES[n]
  if (!probe) throw new Error(`Unknown probe ${n}`)
  return probe(config)
}
