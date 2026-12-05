/** File and process helpers shared by probe-setup and probe-all. */
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  discoveryUrl,
  ENV_FILE_NAME,
  parseDiscovery,
  parseEnvFile,
  parseStackOutputs,
  readCdkContext,
  serializeEnvFile,
  type CdkContext,
  type OAuthEndpoints,
  type StackOutputs,
} from './probe-setup-lib.js'

export const DEFAULT_API_ORIGIN = 'https://auth-api.test.blinkm.io'
export const DEFAULT_STACK_NAME = 'OneBlinkMcpStack'

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

export function envFilePath(root: string = repoRoot): string {
  return join(root, ENV_FILE_NAME)
}

export function readEnvProbe(root: string = repoRoot): Record<string, string> {
  const path = envFilePath(root)
  return existsSync(path) ? parseEnvFile(readFileSync(path, 'utf8')) : {}
}

/** Real environment variables override the file. */
export function mergedEnv(
  env: Record<string, string | undefined>,
  root: string = repoRoot,
): Record<string, string | undefined> {
  return { ...readEnvProbe(root), ...env }
}

export function writeEnvProbe(
  values: Record<string, string | undefined>,
  root: string = repoRoot,
): void {
  const path = envFilePath(root)
  const eol =
    existsSync(path) && readFileSync(path, 'utf8').includes('\r\n')
      ? '\r\n'
      : process.platform === 'win32'
        ? '\r\n'
        : '\n'
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, serializeEnvFile(values, undefined, eol), 'utf8')
  renameSync(tmp, path)
}

export function readCdk(root: string = repoRoot): CdkContext {
  const path = join(root, 'cdk.json')
  if (!existsSync(path)) return { userPoolId: undefined, allowedClientIds: [] }
  return readCdkContext(JSON.parse(readFileSync(path, 'utf8')))
}

/** Asks the AWS CLI for stack outputs. Returns null if unavailable or failing. */
export function fetchStackOutputs(
  stackName: string = DEFAULT_STACK_NAME,
): Promise<StackOutputs | null> {
  return new Promise((resolve) => {
    execFile(
      'aws',
      [
        'cloudformation',
        'describe-stacks',
        '--stack-name',
        stackName,
        '--output',
        'json',
      ],
      { timeout: 20_000, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          resolve(null)
          return
        }
        try {
          resolve(parseStackOutputs(JSON.parse(stdout)))
        } catch {
          resolve(null)
        }
      },
    )
  })
}

export async function discoverEndpoints(
  userPoolId: string,
  cognitoDomain: string | undefined,
  doFetch: typeof fetch = fetch,
): Promise<OAuthEndpoints> {
  let doc: unknown = {}
  try {
    const response = await doFetch(discoveryUrl(userPoolId), {
      signal: AbortSignal.timeout(15_000),
    })
    if (response.ok) doc = await response.json()
  } catch {
    // Fall through: parseDiscovery uses the hosted domain if one is set.
  }
  return parseDiscovery(doc, cognitoDomain)
}
