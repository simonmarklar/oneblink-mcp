import {
  authenticate,
  buildChallenge,
  type AuthContext,
  type TokenVerifier,
} from './auth.js'
import { issuerUrl, type Config } from './config.js'
import type { LogOutcome, Logger } from './logger.js'
import { handleMcpRequest } from './mcp.js'

export const MCP_PATH = '/mcp'
export const METADATA_PATH = '/.well-known/oauth-protected-resource'
const MCP_METADATA_PATH = `${METADATA_PATH}${MCP_PATH}`

export type AppDeps = {
  config: Config
  verifier: TokenVerifier
  logger: Logger
  /** Replaceable in tests. */
  mcpHandler?: (request: Request, auth: AuthContext) => Promise<Response>
}

export type RequestContext = {
  /**
   * Public origin of this server, for example `https://abc.lambda-url.ap-southeast-2.on.aws`.
   * Must come from the platform, never from a client-supplied header.
   */
  origin: string
  requestId: string
}

function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      ...headers,
    },
  })
}

export function createApp(deps: AppDeps) {
  const { config, verifier, logger } = deps
  const mcpHandler = deps.mcpHandler ?? handleMcpRequest

  function metadataResponse(origin: string): Response {
    return json(
      200,
      {
        resource: `${origin}${MCP_PATH}`,
        authorization_servers: [issuerUrl(config)],
        scopes_supported: config.scopes,
        bearer_methods_supported: ['header'],
      },
      { 'cache-control': 'public, max-age=300' },
    )
  }

  async function handle(
    request: Request,
    context: RequestContext,
  ): Promise<{ response: Response; outcome: LogOutcome; auth?: AuthContext }> {
    const url = new URL(request.url)

    if (url.pathname === METADATA_PATH || url.pathname === MCP_METADATA_PATH) {
      if (request.method !== 'GET') {
        return {
          response: json(
            405,
            { error: 'method_not_allowed' },
            { allow: 'GET' },
          ),
          outcome: 'method_not_allowed',
        }
      }
      return { response: metadataResponse(context.origin), outcome: 'ok' }
    }

    if (url.pathname !== MCP_PATH) {
      return {
        response: json(404, { error: 'not_found' }),
        outcome: 'not_found',
      }
    }

    const origin = request.headers.get('origin')
    if (origin !== null && !config.allowedOrigins.includes(origin)) {
      return {
        response: json(403, { error: 'forbidden_origin' }),
        outcome: 'forbidden_origin',
      }
    }

    const result = await authenticate(
      request.headers.get('authorization'),
      verifier,
      config,
    )
    if (!result.ok) {
      const challenge = buildChallenge({
        resourceMetadataUrl: `${context.origin}${MCP_METADATA_PATH}`,
        scopes: config.scopes,
        error: result.error,
      })
      const outcome: LogOutcome =
        result.error === 'insufficient_scope'
          ? 'insufficient_scope'
          : result.error === 'invalid_token'
            ? 'invalid_token'
            : 'unauthenticated'
      return {
        response: json(
          result.status,
          { error: result.error ?? 'unauthorized' },
          { 'www-authenticate': challenge },
        ),
        outcome,
      }
    }

    if (request.method !== 'POST') {
      return {
        response: json(405, { error: 'method_not_allowed' }, { allow: 'POST' }),
        outcome: 'method_not_allowed',
        auth: result.auth,
      }
    }

    return {
      response: await mcpHandler(request, result.auth),
      outcome: 'ok',
      auth: result.auth,
    }
  }

  return async function app(
    request: Request,
    context: RequestContext,
  ): Promise<Response> {
    const url = new URL(request.url)
    const base = {
      requestId: context.requestId,
      method: request.method,
      path: url.pathname,
    }
    try {
      const { response, outcome, auth } = await handle(request, context)
      logger.info('request', {
        ...base,
        outcome,
        status: response.status,
        sub: auth?.sub,
        clientId: auth?.clientId,
      })
      return response
    } catch (error) {
      logger.error('request_failed', {
        ...base,
        outcome: 'error',
        status: 500,
        error: error instanceof Error ? error.name : 'UnknownError',
      })
      return json(500, { error: 'internal_error' })
    }
  }
}
