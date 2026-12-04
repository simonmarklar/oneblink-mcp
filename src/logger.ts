export type LogOutcome =
  | 'ok'
  | 'unauthenticated'
  | 'invalid_token'
  | 'insufficient_scope'
  | 'forbidden_origin'
  | 'not_found'
  | 'method_not_allowed'
  | 'error'

/**
 * Fixed set of fields that may be logged. Tokens and raw claims are
 * deliberately not part of this type so they cannot be logged by accident.
 */
export type LogFields = {
  requestId: string
  outcome: LogOutcome
  method: string
  path: string
  status: number
  sub?: string
  clientId?: string
  error?: string
}

export type Logger = {
  info(event: string, fields: LogFields): void
  error(event: string, fields: LogFields): void
}

const MAX_VALUE_LENGTH = 200

function clean(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  // Strip control characters so values cannot forge extra log lines.
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, MAX_VALUE_LENGTH)
}

function format(level: 'info' | 'error', event: string, fields: LogFields) {
  return JSON.stringify({
    level,
    event,
    requestId: clean(fields.requestId),
    outcome: fields.outcome,
    method: clean(fields.method),
    path: clean(fields.path),
    status: fields.status,
    sub: clean(fields.sub),
    clientId: clean(fields.clientId),
    error: clean(fields.error),
  })
}

export const consoleLogger: Logger = {
  info: (event, fields) => console.log(format('info', event, fields)),
  error: (event, fields) => console.error(format('error', event, fields)),
}
