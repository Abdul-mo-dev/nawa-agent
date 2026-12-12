// Modified for Nawa: product branding and upgrade compatibility.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Guards for the skill-install IPC (apps/shell/src/main/integrations-ipc.ts):
 * a renderer-supplied `dir` may only be a directory the main process vouched
 * for, or a compromised renderer can make it write anywhere on disk.
 */
const h = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  installed: [] as string[],
  dialogResult: { canceled: true, filePaths: [] as string[] },
  openDialog: vi.fn(),
  saveDialog: vi.fn(),
  copyText: vi.fn(),
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => tmpdir() },
  clipboard: { writeText: h.copyText },
  dialog: {
    showOpenDialog: h.openDialog,
    showSaveDialog: h.saveDialog,
  },
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
      h.handlers.set(channel, fn)
    },
  },
}))

vi.mock('@nawa/cli/agent-skills', () => {
  const skillsDir = '/home/me/.claude/skills'
  return {
    LEDGER_KEY: 'agentSkillInstalls',
    bundledSkillFrom: () => ({ name: 'nawa', version: '1.0.0', text: 'x' }),
    buildSkillZip: async () => Buffer.alloc(0),
    detectAgents: () => [{ id: 'claude-code', label: 'Claude Code', skillsDir }],
    agentTarget: (id: string) =>
      id === 'claude-code' ? { id, label: 'Claude Code', skillsDir } : null,
    installSkill: (dir: string) => {
      h.installed.push(dir)
    },
    uninstallSkill: () => false,
    ledgerFromSettings: () => ({ version: '1.0.0', installs: {} }),
    readInstallState: (dir: string) => ({ status: 'missing', path: `${dir}/nawa/SKILL.md` }),
  }
})

vi.mock('@nawa/cli/install', () => ({ inspectCliLink: () => ({ linked: false }) }))

import { registerIntegrationsIpc } from '../src/main/integrations-ipc'
import { INTEGRATIONS_CHANNELS } from '../src/shared/integrations-api'

const AGENT_SKILLS_DIR = '/home/me/.claude/skills'

function invoke(channel: string, ...args: unknown[]): unknown {
  const handler = h.handlers.get(channel)
  if (!handler) throw new Error(`no handler registered for ${channel}`)
  return handler({ sender: home, senderFrame: home.mainFrame }, ...args)
}

let dir = ''
const home = { mainFrame: { url: 'http://localhost:5199/' } }
const settings = { mainFrame: { url: 'http://localhost:5199/#settings' } }
const homeWindow = { webContents: home, isDestroyed: () => false }
const settingsWindow = { webContents: settings, isDestroyed: () => false }
let currentSettings: typeof settingsWindow | null
const settingsEvent = { sender: settings, senderFrame: settings.mainFrame }

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5199/')
  h.handlers.clear()
  h.installed.length = 0
  h.dialogResult = { canceled: true, filePaths: [] }
  h.openDialog.mockImplementation(async () => h.dialogResult)
  h.saveDialog.mockResolvedValue({ canceled: true, filePath: undefined })
  home.mainFrame.url = 'http://localhost:5199/'
  settings.mainFrame.url = 'http://localhost:5199/#settings'
  currentSettings = settingsWindow
  dir = mkdtempSync(join(tmpdir(), 'nawa-integrations-'))
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: nawa\n---\n')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '0.0.0' }))
  registerIntegrationsIpc({
    settingsPath: () => join(dir, 'app-settings.json'),
    window: () => homeWindow as never,
    settingsWindow: () => currentSettings as never,
    cliDir: dir,
    skillPath: join(dir, 'SKILL.md'),
    cliPackageJson: join(dir, 'package.json'),
  })
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

describe('integrations:install-skill', () => {
  it('parents native dialogs to Settings and limits its picked directory grant to that window', async () => {
    const pick = h.handlers.get(INTEGRATIONS_CHANNELS.pickSkillDir)!
    const install = h.handlers.get(INTEGRATIONS_CHANNELS.installSkill)!
    h.dialogResult = { canceled: false, filePaths: ['/Volumes/work/skills'] }
    await expect(pick(settingsEvent, 'Choose skills')).resolves.toBe('/Volumes/work/skills')
    expect(h.openDialog).toHaveBeenCalledWith(
      settingsWindow,
      expect.objectContaining({ title: 'Choose skills' }),
    )
    expect(() =>
      invoke(INTEGRATIONS_CHANNELS.installSkill, { dir: '/Volumes/work/skills' }),
    ).toThrow('unknown skill target')
    install(settingsEvent, { dir: '/Volumes/work/skills' })
    expect(h.installed).toEqual(['/Volumes/work/skills'])
    const save = h.handlers.get(INTEGRATIONS_CHANNELS.saveSkillZip)!
    await expect(save(settingsEvent, 'Export skill')).resolves.toBeNull()
    expect(h.saveDialog).toHaveBeenCalledWith(
      settingsWindow,
      expect.objectContaining({ title: 'Export skill' }),
    )
  })

  it('denies every integration operation to child frames and unregistered lookalike windows', async () => {
    const other = { mainFrame: { ...settings.mainFrame } }
    for (const event of [
      { sender: other, senderFrame: other.mainFrame },
      { sender: settings, senderFrame: { ...settings.mainFrame } },
    ]) {
      for (const channel of Object.values(INTEGRATIONS_CHANNELS)) {
        await expect(
          Promise.resolve().then(() => h.handlers.get(channel)!(event, { agentId: 'claude-code' })),
        ).rejects.toThrow('registered Nawa application frame')
      }
    }
    expect(h.installed).toEqual([])
    expect(h.openDialog).not.toHaveBeenCalled()
    expect(h.saveDialog).not.toHaveBeenCalled()
    expect(h.copyText).not.toHaveBeenCalled()
  })

  it('revokes native Settings access on navigation or closure, including pending folder dialogs', async () => {
    const status = h.handlers.get(INTEGRATIONS_CHANNELS.status)!
    expect(status(settingsEvent)).toMatchObject({ skillVersion: '1.0.0' })
    settings.mainFrame.url = 'http://localhost:5199/other.html#settings'
    expect(() => status(settingsEvent)).toThrow('registered Nawa application frame')
    settings.mainFrame.url = 'http://localhost:5199/#settings'
    let resolve!: (value: { canceled: boolean; filePaths: string[] }) => void
    h.openDialog.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      }),
    )
    const pending = h.handlers.get(INTEGRATIONS_CHANNELS.pickSkillDir)!(settingsEvent, 'Choose')
    currentSettings = null
    resolve({ canceled: false, filePaths: ['/Volumes/work/skills'] })
    await expect(pending).rejects.toThrow('registered Nawa application frame')
    expect(() => status(settingsEvent)).toThrow('registered Nawa application frame')
    currentSettings = settingsWindow
    expect(() =>
      h.handlers.get(INTEGRATIONS_CHANNELS.installSkill)!(settingsEvent, {
        dir: '/Volumes/work/skills',
      }),
    ).toThrow('unknown skill target')
  })

  it('installs into an agent target resolved in the main process', () => {
    invoke(INTEGRATIONS_CHANNELS.installSkill, { agentId: 'claude-code' })
    expect(h.installed).toEqual([AGENT_SKILLS_DIR])
  })

  it('installs into a directory the user picked in the folder dialog', async () => {
    h.dialogResult = { canceled: false, filePaths: ['/Volumes/work/skills'] }
    const picked = await invoke(INTEGRATIONS_CHANNELS.pickSkillDir, 'Pick')
    expect(picked).toBe('/Volumes/work/skills')
    invoke(INTEGRATIONS_CHANNELS.installSkill, { dir: '/Volumes/work/skills' })
    expect(h.installed).toEqual(['/Volumes/work/skills'])
  })

  it('rejects a renderer-supplied directory the main process never vouched for', async () => {
    await expect(
      Promise.resolve().then(() =>
        invoke(INTEGRATIONS_CHANNELS.installSkill, { dir: '/etc/cron.d' }),
      ),
    ).rejects.toThrow('unknown skill target')
    expect(h.installed).toEqual([])
  })
})
