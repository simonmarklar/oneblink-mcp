import { App } from 'aws-cdk-lib'
import { OneBlinkMcpStack } from '../lib/oneblink-mcp-stack.js'

const app = new App()

function listContext(key: string): string[] | undefined {
  const value = app.node.tryGetContext(key) as string | string[] | undefined
  if (value === undefined) return undefined
  const items = Array.isArray(value) ? value : value.split(',')
  return items.map((item) => item.trim()).filter((item) => item.length > 0)
}

const userPoolId = app.node.tryGetContext('userPoolId') as string | undefined
if (!userPoolId) {
  throw new Error('Missing CDK context "userPoolId" (see cdk.json)')
}

new OneBlinkMcpStack(app, 'OneBlinkMcpStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
  userPoolId,
  allowedClientIds: listContext('allowedClientIds'),
  scopes: listContext('scopes'),
  allowedOrigins: listContext('allowedOrigins'),
})
