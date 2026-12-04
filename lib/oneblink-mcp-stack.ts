import { fileURLToPath } from 'node:url'
import {
  Annotations,
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  Tags,
  type StackProps,
} from 'aws-cdk-lib'
import {
  Architecture,
  FunctionUrlAuthType,
  Runtime,
} from 'aws-cdk-lib/aws-lambda'
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs'
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs'
import type { Construct } from 'constructs'
import { ENV_KEYS, loadConfig } from '../src/config.js'

export type OneBlinkMcpStackProps = StackProps & {
  /** Existing LCS Cognito user pool. The stack only reads from it. */
  userPoolId: string
  /**
   * App client IDs created by hand in the user pool (see docs/auth-runbook.md).
   * While empty the Lambda rejects every request.
   */
  allowedClientIds?: string[]
  /** Scopes that must be on an access token. Defaults to `openid`. */
  scopes?: string[]
  /** Browser origins allowed to call the server. Defaults to none. */
  allowedOrigins?: string[]
  /** Caps parallel invocations to limit cost and abuse. */
  reservedConcurrency?: number
}

export class OneBlinkMcpStack extends Stack {
  constructor(scope: Construct, id: string, props: OneBlinkMcpStackProps) {
    super(scope, id, props)

    Tags.of(this).add('Project', 'oneblink-mcp')

    const allowedClientIds = props.allowedClientIds ?? []
    const environment = {
      [ENV_KEYS.userPoolId]: props.userPoolId,
      [ENV_KEYS.allowedClientIds]: allowedClientIds.join(','),
      [ENV_KEYS.scopes]: (props.scopes ?? ['openid']).join(','),
      [ENV_KEYS.allowedOrigins]: (props.allowedOrigins ?? []).join(','),
    }

    if (allowedClientIds.length === 0) {
      Annotations.of(this).addWarning(
        'No allowed client IDs configured. The server will reject every request until one is set.',
      )
      loadConfig({
        ...environment,
        [ENV_KEYS.allowedClientIds]: 'placeholder01',
      })
    } else {
      // Fail at synth time on bad settings instead of at first request.
      loadConfig(environment)
    }

    const logGroup = new LogGroup(this, 'McpLogGroup', {
      retention: RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.RETAIN,
    })

    const fn = new NodejsFunction(this, 'McpFunction', {
      entry: fileURLToPath(new URL('../src/lambda.ts', import.meta.url)),
      handler: 'handler',
      runtime: Runtime.NODEJS_24_X,
      architecture: Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(15),
      reservedConcurrentExecutions: props.reservedConcurrency ?? 10,
      logGroup,
      environment,
      bundling: { sourceMap: true, target: 'node24' },
    })

    // Public URL by design: MCP clients must reach the 401 challenge and the
    // metadata. The function authenticates every other request itself.
    const url = fn.addFunctionUrl({ authType: FunctionUrlAuthType.NONE })

    new CfnOutput(this, 'FunctionUrl', { value: url.url })
    new CfnOutput(this, 'McpServerUrl', {
      description: 'Use this URL when adding the server to an MCP client',
      value: `${url.url}mcp`,
    })
  }
}
