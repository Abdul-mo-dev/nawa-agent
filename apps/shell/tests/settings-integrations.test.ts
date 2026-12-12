// Modified for Nawa: product branding and upgrade compatibility.
/**
 * @vitest-environment jsdom
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HomeApi } from '../src/shared/home-api'
import type { IntegrationsApi, IntegrationsStatus } from '../src/shared/integrations-api'
import { mcpClaudeCommand, mcpConfigJson, mcpLaunch } from '../src/renderer/src/IntegrationsPane'
import { LocaleProvider } from '../src/renderer/src/locale'
import { SettingsModal, type SettingsModalProps } from '../src/renderer/src/SettingsModal'

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  window.aiOffice = {
    getTheme: async () => 'system',
    getDefaultSaveDir: async () => '',
    getAnalyticsEnabled: async () => true,
    getAutoSaveDefault: async () => ({ on: false, updatedAt: 0 }),
    getAiPanelPrefs: async () => ({ fontSize: 'default', spellcheck: true }),
    getUpdateChannel: async () => 'stable',
    getAppVersion: async () => '1.0.0',
    githubStars: async () => null,
  } as unknown as HomeApi
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function click(el: Element | null | undefined): Promise<void> {
  expect(el).toBeTruthy()
  await act(async () => {
    ;(el as HTMLButtonElement).click()
    await Promise.resolve()
  })
  await flush()
}

function buttonWithText(text: string, scope: ParentNode = host): HTMLButtonElement | undefined {
  return [...scope.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)
}

function baseStatus(): IntegrationsStatus {
  return {
    cli: {
      status: 'missing',
      location: '/usr/local/bin/nawa',
      manual: 'sudo ln -sf /Applications/Nawa.app/Contents/Resources/cli/nawa /usr/local/bin/nawa',
      launcherDir: '/Applications/Nawa.app/Contents/Resources/cli',
      ephemeral: false,
      version: '0.4.0',
    },
    skillVersion: '2.1.0',
    skillNeedsCli: '0.4.0',
    agents: [
      {
        id: 'claude-code',
        label: 'Claude Code',
        skillsDir: '/home/u/.claude/skills',
        state: { status: 'missing', path: '/home/u/.claude/skills/nawa/SKILL.md' },
      },
      {
        id: 'codex',
        label: 'Codex',
        skillsDir: '/home/u/.codex/skills',
        state: {
          status: 'outdated',
          path: '/home/u/.codex/skills/nawa/SKILL.md',
          installedVersion: '2.0.0',
          older: true,
        },
      },
      {
        id: 'cursor',
        label: 'Cursor',
        skillsDir: '/home/u/.cursor/skills',
        state: {
          status: 'foreign',
          path: '/home/u/.cursor/skills/nawa/SKILL.md',
          installedVersion: '2.1.0',
        },
      },
    ],
  }
}

async function openIntegrations(
  api: Partial<IntegrationsApi>,
  extra: Partial<SettingsModalProps> = {},
): Promise<void> {
  window.aiOfficeIntegrations = api as IntegrationsApi
  await act(async () => {
    root.render(
      createElement(
        LocaleProvider,
        { initial: 'en' },
        createElement(SettingsModal, {
          status: null,
          loggingOut: false,
          loginWaiting: false,
          loginUrl: null,
          urlCopied: false,
          onOpenLoginUrl: vi.fn(),
          onCopyLoginUrl: vi.fn(),
          onClose: vi.fn(),
          onLogin: vi.fn(),
          onLogout: vi.fn(),
          ...extra,
        }),
      ),
    )
    await Promise.resolve()
  })
  await click(buttonWithText('Integrations'))
}

describe('Settings → Integrations', () => {
  it('reveals and validates the General Agent configuration only on request', async () => {
    const showMcpConfig = vi.fn(async () => {})
    const checkMcpConfig = vi.fn(async () => ['deepwiki'])
    vi.stubGlobal('nawaGeneralAgent', { showMcpConfig, checkMcpConfig })
    await openIntegrations({ status: async () => baseStatus() })
    expect(checkMcpConfig).not.toHaveBeenCalled()
    await click(buttonWithText('Show configuration file'))
    expect(showMcpConfig).toHaveBeenCalledOnce()
    await click(buttonWithText('Check configuration'))
    expect(host.textContent).toContain('Enabled servers: deepwiki')
  })
  it('lists detected agents with their state and offers the matching actions', async () => {
    await openIntegrations({ status: async () => baseStatus(), copyText: async () => {} })
    const rows = [...host.querySelectorAll('.set-intg-row')]
    expect(rows.map((r) => r.getAttribute('data-agent'))).toEqual([
      'claude-code',
      'codex',
      'cursor',
    ])
    expect(rows[0]!.textContent).toContain('Skill not installed')
    expect(buttonWithText('Install', rows[0]!)).toBeTruthy()
    expect(rows[1]!.textContent).toContain('Installed 2.0.0, update to 2.1.0 available')
    expect(buttonWithText('Update', rows[1]!)).toBeTruthy()
    expect(buttonWithText('Uninstall', rows[1]!)).toBeTruthy()
    // foreign and current: shown, no button
    expect(rows[2]!.textContent).toContain('Installed 2.1.0 (not by this app)')
    expect(rows[2]!.querySelectorAll('button')).toHaveLength(0)
    // CLI block: launcher path, PATH state in plain words, the manual command as copyable code
    expect(host.textContent).toContain('/Applications/Nawa.app/Contents/Resources/cli')
    expect(host.textContent).toContain("not on your terminal's PATH")
    expect(host.querySelector('.set-intg-cli code')?.textContent).toContain('sudo ln -sf')
    expect(host.textContent).toContain('skill 2.1.0')
    // guidance: hero steps, one-of-three note, example prompts, npx command shown inline
    expect(host.querySelectorAll('.set-intg-hero-steps li')).toHaveLength(3)
    expect(host.textContent).toContain('Pick any one of these three ways')
    // Example prompts have one shared home instead of repeating under every setup path.
    expect(host.querySelectorAll('.set-intg-example')).toHaveLength(3)
    expect(host.textContent).toContain('npx skills add Abdul-mo-dev/nawa-agent --skill nawa')
    // MCP block: the launcher itself while nawa is not on the PATH, as a command and as JSON
    const mcp = [...host.querySelectorAll('.set-intg-mcp code')].map((c) => c.textContent)
    expect(mcp[0]).toBe(
      'claude mcp add --transport stdio nawa -- /Applications/Nawa.app/Contents/Resources/cli/nawa mcp',
    )
    expect(JSON.parse(mcp[1]!)).toEqual({
      mcpServers: {
        nawa: {
          command: '/Applications/Nawa.app/Contents/Resources/cli/nawa',
          args: ['mcp'],
        },
      },
    })
    expect(host.textContent).toContain('assistant picks one')
  })

  it('preserves an integration confirmation and MCP result across category changes', async () => {
    const read = vi.fn(async () => baseStatus())
    vi.stubGlobal('nawaGeneralAgent', {
      showMcpConfig: vi.fn(async () => {}),
      checkMcpConfig: vi.fn(async () => ['deepwiki']),
    })
    await openIntegrations({ status: read })
    await click(buttonWithText('Check configuration'))
    await click(buttonWithText('Install', host.querySelector('[data-agent="claude-code"]')!))
    expect(host.querySelector('.set-intg-confirm')).not.toBeNull()
    await click(buttonWithText('About'))
    await click(buttonWithText('Integrations'))
    expect(host.textContent).toContain('Enabled servers: deepwiki')
    expect(host.querySelector('.set-intg-confirm')?.textContent).toContain(
      '/home/u/.claude/skills/nawa/SKILL.md',
    )
    expect(read).toHaveBeenCalledOnce()
    const option = host.querySelector<HTMLOptionElement>(
      '.set-category-select option[value="integrations"]',
    )!
    expect(option.textContent).toContain('Unsaved')
  })

  it('keeps failed writes visible and retryable without losing their confirmation', async () => {
    const install = vi
      .fn()
      .mockRejectedValueOnce(new Error('Cannot write to the selected folder'))
      .mockResolvedValue({ status: 'installed' })
    await openIntegrations({ status: async () => baseStatus(), installSkill: install })
    const row = host.querySelector('[data-agent="claude-code"]')!
    await click(buttonWithText('Install', row))
    await click(buttonWithText('Confirm', row))
    expect(host.querySelector('.set-intg-warn[role="alert"]')?.textContent).toContain(
      'Cannot write to the selected folder',
    )
    expect(row.querySelector('.set-intg-confirm')).not.toBeNull()
    await click(buttonWithText('Confirm', row))
    expect(install).toHaveBeenCalledTimes(2)
    expect(row.querySelector('.set-intg-confirm')).toBeNull()
    expect(host.querySelector('.set-intg-warn[role="alert"]')).toBeNull()
  })

  it('keeps a running integration operation alive and prevents close after navigating away', async () => {
    let finish!: (value: unknown) => void
    const install = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const onClose = vi.fn()
    await openIntegrations(
      {
        status: async () => baseStatus(),
        installSkill: install as IntegrationsApi['installSkill'],
      },
      { onClose },
    )
    const row = host.querySelector('[data-agent="claude-code"]')!
    await click(buttonWithText('Install', row))
    await click(buttonWithText('Confirm', row))
    await click(buttonWithText('About'))
    const close = host.querySelector<HTMLButtonElement>('.set-close')!
    expect(close.disabled).toBe(true)
    await click(close)
    expect(onClose).not.toHaveBeenCalled()
    await act(async () => finish({ status: 'installed' }))
    expect(close.disabled).toBe(false)
    await click(close)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('restores each category scroll position when using the compact category selector', async () => {
    await openIntegrations({ status: async () => baseStatus() })
    const pane = host.querySelector<HTMLElement>('.set-pane')!
    const selector = host.querySelector<HTMLSelectElement>('.set-category-select')!
    pane.scrollTop = 280
    await act(async () => {
      selector.value = 'about'
      selector.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(pane.scrollTop).toBe(0)
    pane.scrollTop = 40
    await act(async () => {
      selector.value = 'integrations'
      selector.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(pane.scrollTop).toBe(280)
    expect(host.querySelector('.set-nav-item.active')?.getAttribute('aria-current')).toBe('page')
  })

  it('names the bare command once nawa is on the PATH and runs the app as Node on Windows', () => {
    expect(
      mcpLaunch({
        status: 'present',
        launcherDir: '/Applications/Nawa.app/Contents/Resources/cli',
      }),
    ).toEqual({ command: 'nawa', args: ['mcp'] })
    const winDir = 'C:\\Users\\Jane Doe\\AppData\\Local\\Programs\\Nawa\\resources\\cli'
    const win = {
      command: `${winDir}\\..\\..\\Nawa.exe`,
      args: [`${winDir}\\nawa.cjs`, 'mcp'],
      env: { ELECTRON_RUN_AS_NODE: '1' },
    }
    expect(mcpLaunch({ status: 'missing', launcherDir: winDir })).toEqual(win)
    expect(mcpLaunch({ status: 'present', launcherDir: winDir })).toEqual(win)
    expect(mcpClaudeCommand(win)).toBe(
      `claude mcp add -e ELECTRON_RUN_AS_NODE=1 --transport stdio nawa -- "${win.command}" "${win.args[0]}" mcp`,
    )
    expect(JSON.parse(mcpConfigJson(win))).toEqual({ mcpServers: { nawa: win } })
    expect(
      mcpClaudeCommand({ command: '/Applications/Gen Office.app/cli/nawa', args: ['mcp'] }),
    ).toBe('claude mcp add --transport stdio nawa -- "/Applications/Gen Office.app/cli/nawa" mcp')
  })

  it('writes only after the path was shown and confirmed, then refreshes the row', async () => {
    const status = baseStatus()
    const install = vi.fn(async (target: { agentId?: string; dir?: string }) => {
      const row = status.agents.find((a) => a.id === target.agentId)!
      row.state = { status: 'installed', path: row.state.path, installedVersion: '2.1.0' }
      return row.state
    })
    await openIntegrations({
      status: async () => status,
      installSkill: install as IntegrationsApi['installSkill'],
    })
    const row = host.querySelector('[data-agent="claude-code"]')!
    await click(buttonWithText('Install', row))
    expect(install).not.toHaveBeenCalled()
    expect(row.textContent).toContain('Will write: /home/u/.claude/skills/nawa/SKILL.md')

    await click(buttonWithText('Cancel', row))
    expect(row.querySelector('.set-intg-confirm')).toBeNull()
    expect(install).not.toHaveBeenCalled()

    await click(buttonWithText('Install', row))
    await click(buttonWithText('Confirm', row))
    expect(install).toHaveBeenCalledWith({ agentId: 'claude-code' })
    const after = host.querySelector('[data-agent="claude-code"]')!
    expect(after.getAttribute('data-state')).toBe('installed')
    expect(after.textContent).toContain('Skill 2.1.0 installed · ready in your next chat')
    expect(buttonWithText('Uninstall', after)).toBeTruthy()
  })

  it('installs into a picked folder and saves the zip through the main process', async () => {
    const install = vi.fn(async () => ({
      status: 'installed' as const,
      path: '/x/nawa/SKILL.md',
      installedVersion: '2.1.0',
    }))
    const saveZip = vi.fn(async () => '/Users/u/Downloads/nawa-skill-2.1.0.zip')
    await openIntegrations({
      status: async () => baseStatus(),
      pickSkillDir: async () => '/x',
      installSkill: install,
      saveSkillZip: saveZip,
    })
    await click(buttonWithText('Install into another folder…'))
    expect(host.textContent).toContain('Will write: /x/nawa/SKILL.md')
    await click(buttonWithText('Confirm'))
    expect(install).toHaveBeenCalledWith({ dir: '/x' })

    await click(buttonWithText('Download skill (zip)'))
    expect(saveZip).toHaveBeenCalledWith('Save skill')
    expect(host.textContent).toContain('Saved to /Users/u/Downloads/nawa-skill-2.1.0.zip')
  })

  it('marks the Integrations entry while a detected assistant holds an older skill', async () => {
    const onDue = vi.fn()
    await openIntegrations(
      { status: async () => baseStatus() },
      { skillUpdateDue: true, onSkillUpdateDue: onDue },
    )
    expect(buttonWithText('Integrations')!.querySelector('.set-nav-dot')).toBeTruthy()
    // codex is outdated in baseStatus → the pane reports "update due" once it has probed
    expect(onDue).toHaveBeenLastCalledWith(true)

    const fresh = baseStatus()
    for (const a of fresh.agents) a.state = { status: 'missing', path: a.state.path }
    await openIntegrations(
      { status: async () => fresh },
      { skillUpdateDue: false, onSkillUpdateDue: onDue },
    )
    expect(buttonWithText('Integrations')!.querySelector('.set-nav-dot')).toBeNull()
    expect(onDue).toHaveBeenLastCalledWith(false)
  })
})
