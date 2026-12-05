/**
 * Interactive, idempotent probe setup: `npm run probe:setup [-- --yes]`.
 *
 * Discovers what it can (cdk.json, optional AWS CLI, defaults), asks only for
 * the rest, and writes NON-SECRET values to `.env.probe` in the repo root.
 * Tokens are never requested or stored here. `--yes` / `--non-interactive`
 * keeps existing values and defaults without prompting.
 */
import { createInterface } from 'node:readline/promises'
import { pathToFileURL } from 'node:url'
import {
  DEFAULT_API_ORIGIN,
  DEFAULT_STACK_NAME,
  envFilePath,
  fetchStackOutputs,
  readCdk,
  readEnvProbe,
  writeEnvProbe,
} from './probe-env.js'

interface Field {
  key: string
  label: string
  /** Which probes use the value. */
  feeds: string
  required: boolean
}

export const FIELDS: readonly Field[] = [
  {
    key: 'ONEBLINK_API_ORIGIN',
    label: 'OneBlink API origin',
    feeds: 'all probes',
    required: true,
  },
  {
    key: 'PROBE_USER_POOL_ID',
    label: 'Cognito user pool ID',
    feeds: 'login (all probes)',
    required: true,
  },
  {
    key: 'PROBE_CONSOLE_CLIENT_ID',
    label: 'Console/LCS app client ID (public client with a loopback callback)',
    feeds: 'login for probes 1, 2, 3, 5, 6',
    required: true,
  },
  {
    key: 'PROBE_APP_CLIENT_ID',
    label: "This MCP server's own app client ID",
    feeds: 'login for probe 4',
    required: true,
  },
  {
    key: 'PROBE_REDIRECT_HOST',
    label:
      'Redirect host registered on the app client (localhost or 127.0.0.1)',
    feeds: 'login',
    required: false,
  },
  {
    key: 'PROBE_REDIRECT_PORT',
    label:
      'Loopback port in the registered callback URL (default 8976, so register http://localhost:8976/callback)',
    feeds: 'login',
    required: false,
  },
  {
    key: 'PROBE_COGNITO_DOMAIN',
    label:
      'Cognito hosted domain (only if discovery lacks authorization_endpoint)',
    feeds: 'login',
    required: false,
  },
  {
    key: 'PROBE_ENVIRONMENT_ID',
    label: 'formsAppEnvironmentId',
    feeds: 'probes 2, 4, 6',
    required: false,
  },
  {
    key: 'PROBE_FORM_ID',
    label: 'Form ID with a submission',
    feeds: 'probe 3',
    required: false,
  },
  {
    key: 'PROBE_SUBMISSION_ID',
    label: 'Submission ID',
    feeds: 'probe 3',
    required: false,
  },
  {
    key: 'PROBE_OTHER_ORG_ID',
    label: "Another organisation's ID",
    feeds: 'probe 5',
    required: false,
  },
  {
    key: 'PROBE_OTHER_ENVIRONMENT_ID',
    label: "Another organisation's environment ID",
    feeds: 'probe 5',
    required: false,
  },
]

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const interactive =
    !args.includes('--yes') &&
    !args.includes('--non-interactive') &&
    process.stdin.isTTY === true

  const existing = readEnvProbe()
  const cdk = readCdk()
  const values: Record<string, string | undefined> = { ...existing }
  const found: string[] = []

  const setDefault = (key: string, value: string | undefined, from: string) => {
    if (!values[key] && value) {
      values[key] = value
      found.push(`${key} (from ${from})`)
    }
  }
  setDefault('ONEBLINK_API_ORIGIN', DEFAULT_API_ORIGIN, 'default')
  setDefault('PROBE_USER_POOL_ID', cdk.userPoolId, 'cdk.json')
  setDefault('PROBE_APP_CLIENT_ID', cdk.allowedClientIds[0], 'cdk.json')
  setDefault('PROBE_REDIRECT_HOST', 'localhost', 'default')
  setDefault('PROBE_REDIRECT_PORT', '8976', 'default')

  const stack = await fetchStackOutputs(DEFAULT_STACK_NAME)
  if (stack?.mcpServerUrl) {
    process.stdout.write(`MCP server URL: ${stack.mcpServerUrl}\n`)
  } else {
    process.stdout.write(
      'AWS CLI stack lookup skipped or unavailable (optional).\n',
    )
  }

  if (interactive) {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
      process.stdout.write(
        'Press Enter to keep the value in brackets. Optional values can be left empty.\n',
      )
      for (const field of FIELDS) {
        const current = values[field.key]
        const suffix = current
          ? ` [${current}]`
          : field.required
            ? ''
            : ' (optional)'
        const answer = (
          await rl.question(`${field.label}, feeds ${field.feeds}${suffix}: `)
        ).trim()
        if (answer) values[field.key] = answer
      }
    } finally {
      rl.close()
    }
  }

  writeEnvProbe(values)

  const missing = FIELDS.filter((f) => f.required && !values[f.key])
  const skipped = FIELDS.filter((f) => !f.required && !values[f.key])
  process.stdout.write(`\nWrote ${envFilePath()} (no tokens stored).\n`)
  if (found.length > 0) {
    process.stdout.write(`Discovered: ${found.join(', ')}\n`)
  }
  if (missing.length > 0) {
    process.stdout.write(
      `Missing required: ${missing.map((f) => f.key).join(', ')}\n`,
    )
    process.exitCode = 1
  }
  if (skipped.length > 0) {
    process.stdout.write(
      `Not set (probes that need them will say so): ${skipped.map((f) => `${f.key} [${f.feeds}]`).join(', ')}\n`,
    )
  }
  if (missing.length === 0) {
    process.stdout.write('Next: npm run probe:all\n')
  } else {
    process.stdout.write('Re-run npm run probe:setup to fill the gaps.\n')
  }
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : 'Setup failed'}\n`,
    )
    process.exitCode = 1
  })
}
