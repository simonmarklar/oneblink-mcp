export type TokenType = 'access' | 'id' | 'app-client access'

export interface ProbeResult {
  probe: number
  title: string
  request: string
  tokenType: TokenType | 'none'
  /** HTTP status, or null when no response was received. */
  status: number | null
  conclusion: string
}

export const PROBE_6_APPROVAL_FLAG = '--approve-write'

export class ProbeRefusedError extends Error {}

export function isAccepted(status: number | null): boolean {
  return status !== null && status >= 200 && status < 300
}

export function describeStatus(status: number | null): string {
  if (status === null) return 'no response received'
  if (isAccepted(status)) return 'accepted'
  if (status === 401) return 'rejected (401, token not accepted)'
  if (status === 403) return 'denied (403)'
  return `unexpected status ${status}`
}

/**
 * Renders one Markdown fragment. Only fixed fields are emitted, never response
 * bodies. Throws if any supplied secret appears in the output.
 */
export function formatProbeResult(
  result: ProbeResult,
  secrets: readonly string[] = [],
): string {
  const lines = [
    `### Probe ${result.probe}: ${result.title}`,
    '',
    `- Request: \`${result.request}\``,
    `- Token type: ${result.tokenType}`,
    `- HTTP status: ${result.status ?? 'none'}`,
    `- Conclusion: ${result.conclusion}`,
    '',
  ]
  const output = lines.join('\n')
  for (const secret of secrets) {
    if (secret.length > 0 && output.includes(secret)) {
      throw new Error('Refusing to emit report: it contains a token value')
    }
  }
  return output
}

export function assertWriteApproved(argv: readonly string[]): void {
  if (!argv.includes(PROBE_6_APPROVAL_FLAG)) {
    throw new ProbeRefusedError(
      `Probe 6 writes to the live API. Re-run with ${PROBE_6_APPROVAL_FLAG} after explicit maintainer approval.`,
    )
  }
}
