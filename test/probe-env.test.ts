import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mergedEnv, readEnvProbe, writeEnvProbe } from '../scripts/probe-env.js'

const dirs: string[] = []
function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'probe-env-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('probe-env', () => {
  it('returns empty when .env.probe is missing', () => {
    expect(readEnvProbe(tempRoot())).toEqual({})
  })

  it('reads CRLF files and lets real env override the file', () => {
    const root = tempRoot()
    writeFileSync(
      join(root, '.env.probe'),
      'PROBE_FORM_ID=1\r\nPROBE_USER_POOL_ID=pool\r\n',
    )
    expect(readEnvProbe(root)).toEqual({
      PROBE_FORM_ID: '1',
      PROBE_USER_POOL_ID: 'pool',
    })
    const merged = mergedEnv({ PROBE_FORM_ID: '2' }, root)
    expect(merged.PROBE_FORM_ID).toBe('2')
    expect(merged.PROBE_USER_POOL_ID).toBe('pool')
  })

  it('round-trips written values', () => {
    const root = tempRoot()
    writeEnvProbe({ PROBE_FORM_ID: '7' }, root)
    expect(readEnvProbe(root).PROBE_FORM_ID).toBe('7')
  })
})
