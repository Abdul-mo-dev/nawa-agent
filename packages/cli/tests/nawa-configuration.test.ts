// Modified for Nawa: verify the canonical automation configuration.
import { describe, expect, it } from 'vitest'
import { nawaUserDataDir } from '../src/gui'
import { auditLogPath } from '../src/audit'
import { appLaunch } from '../src/resources'
import { isNawaLauncher } from '../src/agent-mcp'
import { resolveCliVersion } from '../build.mjs'

describe('Nawa automation configuration', () => {
  it('uses configured profile, audit, executable and version overrides', () => {
    expect(nawaUserDataDir({ NAWA_USER_DATA: '/configured-profile' })).toBe('/configured-profile')
    expect(auditLogPath({ NAWA_AUDIT_LOG: 'off' })).toBeNull()
    expect(appLaunch({ NAWA_APP_BIN: '/configured-nawa' })).toEqual({
      command: '/configured-nawa',
      args: [],
    })
    expect(resolveCliVersion({ NAWA_APP_VERSION: '1.2.3' }, '0.1.0')).toBe('1.2.3')
  })
  it('recognizes command, Windows and bundled Nawa MCP launchers', () => {
    expect(isNawaLauncher('nawa')).toBe(true)
    expect(isNawaLauncher('C:\\Nawa\\nawa.cmd')).toBe(true)
    expect(isNawaLauncher('node', ['/app/cli/nawa.cjs', 'mcp'])).toBe(true)
  })
})
