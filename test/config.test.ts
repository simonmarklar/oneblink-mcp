import { describe, expect, it } from 'vitest'
import { issuerUrl, loadConfig } from '../src/config.js'

const valid = {
  USER_POOL_ID: 'ap-southeast-2_AfFQWsYIH',
  ALLOWED_CLIENT_IDS: 'abcdefghij1234567890',
}

describe('loadConfig', () => {
  it('reads valid settings and applies defaults', () => {
    const config = loadConfig(valid)
    expect(config).toEqual({
      userPoolId: 'ap-southeast-2_AfFQWsYIH',
      region: 'ap-southeast-2',
      allowedClientIds: ['abcdefghij1234567890'],
      scopes: ['openid'],
      allowedOrigins: [],
    })
  })

  it('splits and trims lists', () => {
    const config = loadConfig({
      ...valid,
      ALLOWED_CLIENT_IDS: ' abcdefghij1234567890 , zyxwvutsrq0987654321 ',
      REQUIRED_SCOPES: 'openid, email',
      ALLOWED_ORIGINS: 'https://app.example.com',
    })
    expect(config.allowedClientIds).toHaveLength(2)
    expect(config.scopes).toEqual(['openid', 'email'])
    expect(config.allowedOrigins).toEqual(['https://app.example.com'])
  })

  it('requires a user pool ID', () => {
    expect(() =>
      loadConfig({ ALLOWED_CLIENT_IDS: valid.ALLOWED_CLIENT_IDS }),
    ).toThrow('USER_POOL_ID')
  })

  it('rejects a malformed user pool ID', () => {
    expect(() => loadConfig({ ...valid, USER_POOL_ID: 'not-a-pool' })).toThrow(
      'valid user pool ID',
    )
  })

  it('requires at least one client ID', () => {
    expect(() => loadConfig({ ...valid, ALLOWED_CLIENT_IDS: ' , ' })).toThrow(
      'at least one',
    )
    expect(() => loadConfig({ USER_POOL_ID: valid.USER_POOL_ID })).toThrow(
      'ALLOWED_CLIENT_IDS',
    )
  })

  it('rejects malformed client IDs and scopes', () => {
    expect(() =>
      loadConfig({ ...valid, ALLOWED_CLIENT_IDS: 'bad id!' }),
    ).toThrow('invalid client ID')
    expect(() =>
      loadConfig({ ...valid, REQUIRED_SCOPES: 'bad"scope' }),
    ).toThrow('invalid scope')
  })

  it('rejects origins that are not plain https origins', () => {
    for (const origin of [
      'http://app.example.com',
      'https://app.example.com/path',
      'nonsense',
    ]) {
      expect(() => loadConfig({ ...valid, ALLOWED_ORIGINS: origin })).toThrow(
        'ALLOWED_ORIGINS',
      )
    }
  })
})

describe('issuerUrl', () => {
  it('builds the Cognito issuer', () => {
    expect(
      issuerUrl({
        userPoolId: 'ap-southeast-2_AfFQWsYIH',
        region: 'ap-southeast-2',
      }),
    ).toBe(
      'https://cognito-idp.ap-southeast-2.amazonaws.com/ap-southeast-2_AfFQWsYIH',
    )
  })
})
