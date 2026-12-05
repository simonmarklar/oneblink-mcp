/**
 * Probe harness for docs/research-sdk-to-raw-api.md section 7.
 *
 * Usage: npm run probe -- [1|2|3|4|5|6 ...] [--approve-write]
 * Prints one Markdown fragment per probe. Token values are read from the
 * environment and never printed.
 *
 * For the automated flow (setup, Cognito login, report writing) use
 * `npm run probe:setup` then `npm run probe:all`. This script is the manual
 * path for when you already have tokens in the environment.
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
import { pathToFileURL } from 'node:url'
import { formatProbeResult } from './probe-lib.js'
import {
  configFromEnv,
  DEFAULT_PROBES,
  runProbe,
  secretsOf,
} from './probe-runner.js'

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const config = configFromEnv(process.env, args)
  const secrets = secretsOf(config)
  const selected = args.filter((a) => /^[1-6]$/.test(a)).map(Number)
  const run = selected.length > 0 ? selected : [...DEFAULT_PROBES]
  for (const n of run) {
    for (const result of await runProbe(n, config)) {
      process.stdout.write(`${formatProbeResult(result, secrets)}\n`)
    }
  }
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : 'Probe failed'}\n`,
    )
    process.exitCode = 1
  })
}
