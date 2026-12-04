import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda'
import { createApp } from './app.js'
import { createTokenVerifier } from './auth.js'
import { loadConfig } from './config.js'
import { toRequest } from './event.js'
import { consoleLogger } from './logger.js'

// Loaded once per cold start. A bad configuration fails the first invocation.
const config = loadConfig()
const app = createApp({
  config,
  verifier: createTokenVerifier(config),
  logger: consoleLogger,
})

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyStructuredResultV2> {
  const { request, origin } = toRequest(event)
  const response = await app(request, {
    origin,
    requestId: event.requestContext.requestId,
  })
  const headers: Record<string, string> = {}
  response.headers.forEach((value, name) => {
    headers[name] = value
  })
  return {
    statusCode: response.status,
    headers,
    body: await response.text(),
  }
}
