import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import type { AuthContext } from './auth.js'

function createServer(auth: AuthContext): McpServer {
  const server = new McpServer({ name: 'oneblink-mcp', version: '0.1.0' })

  server.registerTool(
    'whoami',
    {
      title: 'Who am I',
      description:
        'Returns the identity of the authenticated caller. Used to check sign-in.',
    },
    () => {
      const identity = {
        sub: auth.sub,
        username: auth.username,
        client_id: auth.clientId,
        scope: auth.scopes.join(' '),
      }
      return {
        content: [{ type: 'text', text: JSON.stringify(identity) }],
      }
    },
  )

  return server
}

/**
 * Handles one MCP request in stateless mode. A fresh server and transport are
 * created per request because a Lambda holds no session between invocations.
 */
export async function handleMcpRequest(
  request: Request,
  auth: AuthContext,
): Promise<Response> {
  const server = createServer(auth)
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  await server.connect(transport)
  try {
    return await transport.handleRequest(request)
  } finally {
    await transport.close()
    await server.close()
  }
}
