import { App } from 'aws-cdk-lib'
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions'
import { describe, expect, it } from 'vitest'
import { OneBlinkMcpStack } from '../lib/oneblink-mcp-stack.js'

function build(
  props: Partial<ConstructorParameters<typeof OneBlinkMcpStack>[2]> = {},
) {
  const app = new App()
  const stack = new OneBlinkMcpStack(app, 'TestStack', {
    userPoolId: 'ap-southeast-2_AfFQWsYIH',
    allowedClientIds: ['abcdefghij1234567890'],
    ...props,
  })
  return { stack, template: Template.fromStack(stack) }
}

describe('OneBlinkMcpStack', () => {
  const { stack, template } = build()

  it('is tagged with the project name', () => {
    expect(stack.tags.tagValues()).toMatchObject({ Project: 'oneblink-mcp' })
  })

  it('creates one Lambda with configuration and a concurrency cap', () => {
    template.resourceCountIs('AWS::Lambda::Function', 1)
    template.hasResourceProperties('AWS::Lambda::Function', {
      Architectures: ['arm64'],
      ReservedConcurrentExecutions: 10,
      Environment: {
        Variables: {
          USER_POOL_ID: 'ap-southeast-2_AfFQWsYIH',
          ALLOWED_CLIENT_IDS: 'abcdefghij1234567890',
          REQUIRED_SCOPES: 'openid',
          ALLOWED_ORIGINS: '',
        },
      },
    })
  })

  it('exposes a Function URL that the code authenticates itself', () => {
    template.hasResourceProperties('AWS::Lambda::Url', { AuthType: 'NONE' })
    template.hasOutput('McpServerUrl', {})
  })

  it('keeps logs for one month and retains them on delete', () => {
    template.hasResource('AWS::Logs::LogGroup', {
      Properties: { RetentionInDays: 30 },
      DeletionPolicy: 'Retain',
    })
  })

  it('grants no wildcard IAM permissions', () => {
    const policies = template.findResources('AWS::IAM::Policy')
    expect(JSON.stringify(policies)).not.toMatch(
      /"Action":"\*"|"Resource":"\*"/,
    )
    expect(Object.keys(policies)).toHaveLength(0)
  })

  it('fails at synth time on invalid settings', () => {
    expect(() => build({ userPoolId: 'bad' })).toThrow('valid user pool ID')
    expect(() => build({ allowedClientIds: ['bad id'] })).toThrow(
      'invalid client ID',
    )
  })

  it('warns when no client IDs are configured', () => {
    const { stack: empty } = build({ allowedClientIds: [] })
    Annotations.fromStack(empty).hasWarning(
      '*',
      Match.stringLikeRegexp('No allowed client IDs'),
    )
  })
})
