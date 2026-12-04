import type { APIGatewayProxyEventV2 } from 'aws-lambda'

const FUNCTION_URL_HOST = /^[a-z0-9]+\.lambda-url\.[a-z0-9-]+\.on\.aws$/

/**
 * Converts a Function URL event into a web `Request`. The origin comes from
 * `requestContext.domainName`, which AWS sets. The client-supplied `Host`
 * header is ignored.
 */
export function toRequest(event: APIGatewayProxyEventV2): {
  request: Request
  origin: string
} {
  const domainName = event.requestContext.domainName
  if (!FUNCTION_URL_HOST.test(domainName)) {
    throw new Error('Unexpected request domain')
  }
  const origin = `https://${domainName}`
  const query = event.rawQueryString ? `?${event.rawQueryString}` : ''
  const headers = new Headers()
  for (const [name, value] of Object.entries(event.headers ?? {})) {
    if (value !== undefined && name.toLowerCase() !== 'host') {
      headers.set(name, value)
    }
  }
  const method = event.requestContext.http.method
  let body: string | Buffer | undefined
  if (method !== 'GET' && method !== 'HEAD' && event.body) {
    body = event.isBase64Encoded
      ? Buffer.from(event.body, 'base64')
      : event.body
  }
  const request = new Request(`${origin}${event.rawPath}${query}`, {
    method,
    headers,
    body,
  })
  return { request, origin }
}
