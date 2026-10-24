import { describe, expect, it } from 'vitest'
import { nawaUserDataDir } from '../src/gui'
import { auditLogPath } from '../src/audit'
import { appLaunch } from '../src/resources'
import { isNawaLauncher } from '../src/agent-mcp'
import { resolveCliVersion } from '../build.mjs'

describe('legacy automation compatibility', () => {
  it('accepts old environment overrides while preferring Nawa configuration', () => {
    expect(nawaUserDataDir({ GENOFFICE_USER_DATA: '/legacy-profile' })).toBe('/legacy-profile')
    expect(
      nawaUserDataDir({
        NAWA_USER_DATA: '/current-profile',
        GENOFFICE_USER_DATA: '/legacy-profile',
      }),
    ).toBe('/current-profile')
    expect(auditLogPath({ GENOFFICE_AUDIT_LOG: 'off' })).toBeNull()
    expect(appLaunch({ GENOFFICE_APP_BIN: '/legacy-app' })).toEqual({
      command: '/legacy-app',
      args: [],
    })
    expect(appLaunch({ NAWA_APP_BIN: '/nawa', GENOFFICE_APP_BIN: '/legacy-app' })).toEqual({
      command: '/nawa',
      args: [],
    })
    expect(resolveCliVersion({ GENOFFICE_APP_VERSION: '1.2.3' }, '0.1.0')).toBe('1.2.3')
  })
  it('recognizes legacy MCP launchers and bundled entry points', () => {
    expect(isNawaLauncher('genoffice')).toBe(true)
    expect(isNawaLauncher('C:\\Nawa\\genoffice.cmd')).toBe(true)
    expect(isNawaLauncher('node', ['/app/cli/genoffice.cjs', 'mcp'])).toBe(true)
    expect(isNawaLauncher('node', ['/app/cli/nawa.cjs', 'mcp'])).toBe(true)
  })
})
