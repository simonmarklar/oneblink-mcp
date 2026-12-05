/**
 * One-command probe run: `npm run probe:all -- [--probes 1,2,3] [--approve-write]
 * [--no-report] [--no-open] [--port N]`.
 *
 * Loads `.env.probe` (real environment variables win), logs in to Cognito with
 * PKCE for the Console client and this server's own client, runs the probes,
 * prints each Markdown fragment and updates docs/probe-report.md. Tokens stay
 * in memory and are never printed or written. Probe 6 needs --approve-write.
 */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { login as defaultLogin, promptHidden } from './probe-login.js'
import {
  assertWriteApproved,
  formatProbeResult,
  PROBE_6_APPROVAL_FLAG,
  type ProbeResult,
  type TokenType,
} from './probe-lib.js'
import { discoverEndpoints, mergedEnv, readCdk, repoRoot } from './probe-env.js'
import { buildReportBlock, writeReportFile } from './probe-report-lib.js'
import {
  configFromEnv,
  DEFAULT_PROBES,
  runProbe,
  secretsOf,
  type ProbeConfig,
} from './probe-runner.js'
import {
  formatClaimsSummary,
  scrub,
  type OAuthEndpoints,
  type TokenSet,
} from './probe-setup-lib.js'

const CONSOLE_PROBES = [1, 2, 3, 5, 6]

export interface Selection {
  probes: number[]
  /** The approval flag is absent, so Probe 6 will not run. */
  write6Skipped: boolean
}

/** Chooses probes. Probe 6 is only ever selected with --approve-write. */
export function selectProbes(argv: readonly string[]): Selection {
  const approved = argv.includes(PROBE_6_APPROVAL_FLAG)
  let requested: number[] = [...DEFAULT_PROBES]
  const index = argv.findIndex(
    (a) => a === '--probes' || a.startsWith('--probes='),
  )
  if (index !== -1) {
    const arg = argv[index] as string
    const raw = arg.includes('=') ? arg.split('=')[1] : argv[index + 1]
    requested = (raw ?? '')
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 6)
    if (requested.length === 0)
      throw new Error('--probes needs a list like 1,2,3')
  } else if (approved) {
    requested.push(6)
  }
  const probes = [...new Set(requested)]
    .filter((n) => n !== 6 || approved)
    .sort((a, b) => a - b)
  return { probes, write6Skipped: !approved }
}

/** Names of required settings missing for the chosen probes. */
export function missingSettings(
  probes: readonly number[],
  env: Record<string, string | undefined>,
): string[] {
  const missing = new Set<string>()
  const need = (key: string, ok = !!env[key]): void => {
    if (!ok) missing.add(key)
  }
  need('ONEBLINK_API_ORIGIN')
  const hasConsoleTokens = !!env.PROBE_ACCESS_TOKEN && !!env.PROBE_ID_TOKEN
  if (probes.some((p) => CONSOLE_PROBES.includes(p)) && !hasConsoleTokens) {
    need('PROBE_USER_POOL_ID')
    need('PROBE_CONSOLE_CLIENT_ID')
  }
  if (probes.includes(4) && !env.PROBE_APP_ACCESS_TOKEN) {
    need('PROBE_USER_POOL_ID')
  }
  if (probes.includes(2) || probes.includes(6)) need('PROBE_ENVIRONMENT_ID')
  if (probes.includes(3)) {
    need('PROBE_FORM_ID')
    need('PROBE_SUBMISSION_ID')
  }
  if (probes.includes(5)) {
    need(
      'PROBE_OTHER_ORG_ID or PROBE_OTHER_ENVIRONMENT_ID',
      !!env.PROBE_OTHER_ORG_ID || !!env.PROBE_OTHER_ENVIRONMENT_ID,
    )
  }
  return [...missing]
}

export interface RunAllOptions {
  argv: readonly string[]
  env: Record<string, string | undefined>
  /** Report file path, or null to skip writing. */
  reportPath: string | null
  out: (text: string) => void
  err: (text: string) => void
  login?: typeof defaultLogin
  discover?: (
    userPoolId: string,
    cognitoDomain: string | undefined,
  ) => Promise<OAuthEndpoints>
  fetch?: typeof fetch
  openBrowser?: (url: string) => void | Promise<void>
  /** Offer a hidden paste prompt when login fails. */
  interactive?: boolean
  now?: () => Date
}

/** Default loopback port. Register http://localhost:8976/callback on the app client. */
export const DEFAULT_REDIRECT_PORT = 8976

function parsePort(value: string | undefined): number | undefined {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : undefined
}

function flagValue(argv: readonly string[], name: string): string | undefined {
  const i = argv.findIndex((a) => a === name || a.startsWith(`${name}=`))
  if (i === -1) return undefined
  const arg = argv[i] as string
  return arg.includes('=') ? arg.split('=')[1] : argv[i + 1]
}

/** Runs everything. Returns the process exit code. */
export async function runAll(o: RunAllOptions): Promise<number> {
  const { env } = o
  const { probes, write6Skipped } = selectProbes(o.argv)
  if (write6Skipped) {
    o.out(
      `Probe 6 skipped: it writes to the live API and needs ${PROBE_6_APPROVAL_FLAG} after explicit maintainer approval.\n`,
    )
  }
  if (probes.includes(6)) assertWriteApproved(o.argv)

  const missing = missingSettings(probes, env)
  if (missing.length > 0) {
    o.err(
      `Missing settings: ${missing.join(', ')}. Run \`npm run probe:setup\` first.\n`,
    )
    return 1
  }

  const config: ProbeConfig = configFromEnv(env, o.argv)
  if (o.fetch) config.fetch = o.fetch
  let failed = false
  const doLogin = o.login ?? defaultLogin
  const discover =
    o.discover ?? ((pool, domain) => discoverEndpoints(pool, domain))
  const noOpen = o.argv.includes('--no-open')
  const port =
    parsePort(flagValue(o.argv, '--port')) ??
    parsePort(env.PROBE_REDIRECT_PORT) ??
    DEFAULT_REDIRECT_PORT
  const redirectHost =
    env.PROBE_REDIRECT_HOST === '127.0.0.1' ? '127.0.0.1' : 'localhost'

  const acquire = async (
    label: string,
    clientId: string,
  ): Promise<TokenSet | null> => {
    o.out(`Logging in with the ${label} app client...\n`)
    try {
      const endpoints = await discover(
        env.PROBE_USER_POOL_ID as string,
        env.PROBE_COGNITO_DOMAIN,
      )
      return await doLogin({
        clientId,
        endpoints,
        redirectHost,
        port,
        scope: 'openid',
        log: (m) => o.out(`${m}\n`),
        ...(noOpen ? { openBrowser: () => undefined } : {}),
        ...(o.openBrowser && !noOpen ? { openBrowser: o.openBrowser } : {}),
        ...(o.fetch ? { fetch: o.fetch } : {}),
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'login failed'
      o.err(
        `Login failed for the ${label} client: ${scrub(message, secretsOf(config))}\n`,
      )
      return null
    }
  }

  const paste = async (type: TokenType, name: string): Promise<void> => {
    if (!o.interactive || config.tokens[type]) return
    const value = await promptHidden(
      `Paste ${name} (input hidden, Enter to skip): `,
    )
    if (value) config.tokens[type] = value
  }

  // Console client: one login yields access and ID tokens.
  if (probes.some((p) => CONSOLE_PROBES.includes(p))) {
    if (!config.tokens.access || !config.tokens.id) {
      const tokens = await acquire(
        'Console',
        env.PROBE_CONSOLE_CLIENT_ID as string,
      )
      if (tokens) {
        config.tokens.access ??= tokens.accessToken
        if (tokens.idToken) config.tokens.id ??= tokens.idToken
      } else {
        await paste('access', 'PROBE_ACCESS_TOKEN')
        await paste('id', 'PROBE_ID_TOKEN')
        failed = !config.tokens.access
      }
    }
  }

  // Own app client for Probe 4.
  let run = [...probes]
  if (probes.includes(4) && !config.tokens['app-client access']) {
    if (!env.PROBE_APP_CLIENT_ID) {
      o.out(
        'Probe 4 skipped: no PROBE_APP_CLIENT_ID or PROBE_APP_ACCESS_TOKEN. Add the server app client to cdk.json allowedClientIds and run npm run probe:setup.\n',
      )
      run = run.filter((p) => p !== 4)
    } else {
      const tokens = await acquire('MCP server', env.PROBE_APP_CLIENT_ID)
      if (tokens) config.tokens['app-client access'] = tokens.accessToken
      else {
        await paste('app-client access', 'PROBE_APP_ACCESS_TOKEN')
        if (!config.tokens['app-client access']) failed = true
      }
    }
  }

  for (const [type, label] of [
    ['access', 'Console access token'],
    ['id', 'Console ID token'],
    ['app-client access', 'MCP app client access token'],
  ] as const) {
    const token = config.tokens[type]
    if (token) o.out(`${formatClaimsSummary(label, token)}\n`)
  }

  const secrets = secretsOf(config)
  const results: ProbeResult[] = []
  for (const n of run) {
    try {
      for (const result of await runProbe(n, config)) {
        results.push(result)
        o.out(`${formatProbeResult(result, secrets)}\n`)
      }
    } catch (error) {
      failed = true
      const message = error instanceof Error ? error.message : 'probe failed'
      o.err(`Probe ${n} failed: ${scrub(message, secrets)}\n`)
    }
  }

  // A created but unarchived throwaway form needs manual cleanup.
  if (
    results.some(
      (r) =>
        r.probe === 6 &&
        r.title === 'Archive throwaway form' &&
        !(r.status !== null && r.status >= 200 && r.status < 300),
    )
  ) {
    failed = true
    o.err(
      'Probe 6 left a TEST-probe-* form that was not archived. Archive it manually.\n',
    )
  }

  if (o.reportPath && results.length > 0) {
    const now = (o.now ?? (() => new Date()))()
    const block = buildReportBlock({
      date: now.toISOString(),
      apiOrigin: config.apiOrigin,
      results,
      writeApproved: run.includes(6),
      secrets,
    })
    writeReportFile(o.reportPath, block)
    o.out(`Updated ${o.reportPath}\n`)
  }
  return failed ? 1 : 0
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const env = mergedEnv(process.env)
  if (!env.PROBE_USER_POOL_ID) {
    const pool = readCdk().userPoolId
    if (pool) env.PROBE_USER_POOL_ID = pool
  }
  process.exitCode = await runAll({
    argv,
    env,
    reportPath: argv.includes('--no-report')
      ? null
      : join(repoRoot, 'docs', 'probe-report.md'),
    out: (t) => process.stdout.write(t),
    err: (t) => process.stderr.write(t),
    interactive: process.stdin.isTTY === true,
  })
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : 'Probe run failed'}\n`,
    )
    process.exitCode = 1
  })
}
