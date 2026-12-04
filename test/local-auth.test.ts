import { describe, expect, it } from 'vitest'
import { createStaticTokenVerifier } from '../src/local-auth.js'

describe('createStaticTokenVerifier', () => {
  const secret = 'a-long-enough-local-secret'
  const verifier = createStaticTokenVerifier(secret, ['openid'])

  it('accepts the shared secret', async () => {
    const claims = await verifier.verify(secret)
    expect(claims.scope).toBe('openid')
    expect(claims.sub).toBe('local-dev-user')
  })

  it('rejects any other token', async () => {
    await expect(verifier.verify('a-different-local-secret!')).rejects.toThrow()
    await expect(verifier.verify('short')).rejects.toThrow()
  })

  it('rejects a short secret', () => {
    expect(() => createStaticTokenVerifier('short', ['openid'])).toThrow()
  })
})
