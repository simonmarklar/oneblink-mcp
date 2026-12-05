/**
 * Probe harness for docs/research-sdk-to-raw-api.md section 7.
 *
 * Usage: npm run probe -- [1|2|3|4|5|6 ...] [--approve-write]
 * Prints one Markdown fragment per probe. Token values are read from the
 * environment and never printed.
 *
 * Environment:
 *   ONEBLINK_API_ORIGIN       https origin of the OneBlink API (required)
 *   PROBE_ACCESS_TOKEN        Cognito access token (probes 1 to 3, 5, 6)
 *   PROBE_ID_TOKEN            Cognito ID token (probes 1, 2)
 *   PROBE_APP_ACCESS_TOKEN    access token from this server's own app client (probe 4)
 *   PROBE_ENVIRONMENT_ID      formsAppEnvironmentId (probe 2)
 *   PROBE_FORM_ID             form ID (probe 3)
 *   PROBE_SUBMISSION_ID       submission ID (probe 3)
 *   PROBE_OTHER_ORG_ID        another organisation's ID (probe 5)
 *   PROBE_OTHER_ENVIRONMENT_ID  another organisation's environment ID (probe 5)
 */
import {
  assertWriteApproved,
  describeStatus,
  formatProbeResult,
  isAccepted,
  type ProbeResult,
  type TokenType,
} from './probe-lib.js'

const env = process.env

function required(name: string): string {
  const value = env[name]
  if (!value) throw new Error(`Missing environment variable ${name}`)
  return value
}

function origin(): string {
  const url = new URL(required('ONEBLINK_API_ORIGIN'))
  if (url.protocol !== 'https:' || url.pathname !== '/') {
    throw new Error('ONEBLINK_API_ORIGIN must be an https origin with no path')
  }
  return url.origin
}

const tokens: Record<TokenType, string | undefined> = {
  access: env.PROBE_ACCESS_TOKEN,
  id: env.PROBE_ID_TOKEN,
  'app-client access': env.PROBE_APP_ACCESS_TOKEN,
}

const secrets = Object.values(tokens).filter((t): t is string => !!t)

async function call(
  method: string,
  path: string,
  tokenType: TokenType,
  body?: unknown,
): Promise<number | null> {
  const token = tokens[tokenType]
  if (!token) throw new Error(`No token supplied for token type "${tokenType}"`)
  try {
    const response = await fetch(new URL(path, origin()), {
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

function q(params: Record<string, string>): string {
  return new URLSearchParams(params).toString()
}

async function probeGet(
  probe: number,
  title: string,
  path: string,
  tokenType: TokenType,
  conclude: (status: number | null) => string = describeStatus,
): Promise<ProbeResult> {
  const status = await call('GET', path, tokenType)
  return {
    probe,
    title,
    request: `GET ${redactPath(path)}`,
    tokenType,
    status,
    conclusion: conclude(status),
  }
}

/** Identifiers are not secret but are omitted to keep the report portable. */
function redactPath(path: string): string {
  return path
    .replace(/=[^&]+/g, '=<value>')
    .replace(/\/(forms|submissions)\/[^/?]+/g, '/$1/<id>')
}

async function probe1(): Promise<ProbeResult[]> {
  return [
    await probeGet(1, 'Organisations', '/organisations', 'access'),
    await probeGet(1, 'Organisations', '/organisations', 'id'),
  ]
}

async function probe2(): Promise<ProbeResult[]> {
  const path = `/v2/forms?${q({
    formsAppEnvironmentId: required('PROBE_ENVIRONMENT_ID'),
    limit: '1',
  })}`
  return [
    await probeGet(2, 'Forms list', path, 'access'),
    await probeGet(2, 'Forms list', path, 'id'),
  ]
}

async function probe3(): Promise<ProbeResult[]> {
  const formId = required('PROBE_FORM_ID')
  const submissionId = required('PROBE_SUBMISSION_ID')
  return [
    await probeGet(
      3,
      'Submission metadata',
      `/form-submission-meta?${q({ formId, limit: '1' })}`,
      'access',
    ),
    await probeGet(
      3,
      'Submission data',
      `/storage/forms/${encodeURIComponent(formId)}/submissions/${encodeURIComponent(submissionId)}`,
      'access',
    ),
  ]
}

async function probe4(): Promise<ProbeResult[]> {
  const results = [
    await probeGet(4, 'Organisations', '/organisations', 'app-client access'),
  ]
  if (env.PROBE_ENVIRONMENT_ID) {
    results.push(
      await probeGet(
        4,
        'Forms list',
        `/v2/forms?${q({ formsAppEnvironmentId: env.PROBE_ENVIRONMENT_ID, limit: '1' })}`,
        'app-client access',
      ),
    )
  }
  return results
}

async function probe5(): Promise<ProbeResult[]> {
  const params: Record<string, string> = { limit: '1' }
  if (env.PROBE_OTHER_ORG_ID) params.organisationId = env.PROBE_OTHER_ORG_ID
  if (env.PROBE_OTHER_ENVIRONMENT_ID) {
    params.formsAppEnvironmentId = env.PROBE_OTHER_ENVIRONMENT_ID
  }
  if (!params.organisationId && !params.formsAppEnvironmentId) {
    throw new Error(
      'Set PROBE_OTHER_ORG_ID or PROBE_OTHER_ENVIRONMENT_ID for probe 5',
    )
  }
  const status = await call('GET', `/v2/forms?${q(params)}`, 'access')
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
async function probe6(argv: readonly string[]): Promise<ProbeResult[]> {
  assertWriteApproved(argv)
  const name = `TEST-probe-${Date.now()}`
  const environmentId = required('PROBE_ENVIRONMENT_ID')
  const token = tokens.access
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
  let createStatus: number | null = null
  let formId: number | undefined
  try {
    const response = await fetch(new URL('/forms', origin()), {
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

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const selected = args.filter((a) => /^[1-6]$/.test(a)).map(Number)
  const run = selected.length > 0 ? selected : [1, 2, 3, 4, 5]
  const probes: Record<number, () => Promise<ProbeResult[]>> = {
    1: probe1,
    2: probe2,
    3: probe3,
    4: probe4,
    5: probe5,
    6: () => probe6(args),
  }
  for (const n of run) {
    const results = await probes[n]!()
    for (const result of results) {
      process.stdout.write(`${formatProbeResult(result, secrets)}\n`)
    }
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'Probe failed'}\n`,
  )
  process.exitCode = 1
})
