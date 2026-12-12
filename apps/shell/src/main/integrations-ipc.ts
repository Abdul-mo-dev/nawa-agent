// Modified for Nawa: product branding and upgrade compatibility.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  app,
  clipboard,
  dialog,
  ipcMain,
  type BrowserWindow,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron'
import {
  agentTarget,
  bundledSkillFrom,
  buildSkillZip,
  detectAgents,
  installSkill,
  LEDGER_KEY,
  ledgerFromSettings,
  readInstallState,
  uninstallSkill,
  type BundledSkill,
  type SkillLedger,
} from '@nawa/cli/agent-skills'
import { inspectCliLink } from '@nawa/cli/install'
import { readAppSettings, writeAppSetting } from './app-settings'
import { isEphemeralInstall } from './cli-link'
import { isInstallableSkillDir } from './skill-target'
import {
  INTEGRATIONS_CHANNELS,
  type AgentId,
  type IntegrationsStatus,
  type SkillInstallState,
} from '../shared/integrations-api'

export interface IntegrationsDeps {
  settingsPath: () => string
  /** The registered shell and Settings windows. Dialogs attach to their initiating window. */
  window: () => BrowserWindow | null
  settingsWindow?: () => BrowserWindow | null | undefined
  /** directory holding nawa / nawa.cmd and, packaged, skills/nawa/SKILL.md */
  cliDir: string
  /** skills/nawa/SKILL.md (repo file in dev, Resources/cli/skills/... packaged) */
  skillPath: string
  /** packages/cli/package.json (its version is the CLI version) */
  cliPackageJson: string
}

/** Settings → Integrations: probe, install, uninstall, zip. No write happens without a click in that pane. */
export function registerIntegrationsIpc(deps: IntegrationsDeps): void {
  const source = new URL(
    (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) ||
      pathToFileURL(join(__dirname, '../renderer/index.html')).href,
  )
  source.hash = ''
  const assertAccess = (event: IpcMainInvokeEvent): BrowserWindow => {
    const window = [deps.window(), deps.settingsWindow?.()].find(
      (candidate) =>
        candidate && !candidate.isDestroyed() && candidate.webContents === event.sender,
    )
    if (
      !window ||
      !event.senderFrame ||
      event.senderFrame !== window.webContents.mainFrame ||
      event.senderFrame.url.split('#')[0] !== source.href
    )
      throw new Error('Integrations are available only in the registered Nawa application frame.')
    return window
  }
  const readBundled = (): Buffer => {
    // The rebrand renamed the skill directory in one call site before; try the
    // configured path first, then the sibling nawa/Nawa locations, so a
    // missing file degrades the Integrations pane instead of throwing ENOENT.
    const alternatives = [deps.skillPath]
    if (deps.skillPath.includes('Nawa')) {
      alternatives.push(deps.skillPath.split('Nawa').join('nawa'))
    }
    if (deps.skillPath.includes('nawa')) {
      alternatives.push(deps.skillPath.split('nawa').join('Nawa'))
    }
    for (const candidate of new Set(alternatives)) {
      try {
        return readFileSync(candidate)
      } catch {
        /* try the next candidate */
      }
    }
    throw new Error(`Bundled skill not found (looked for ${deps.skillPath}).`)
  }
  const bundled = (): BundledSkill => bundledSkillFrom(readBundled())
  const ledger = (): SkillLedger => ledgerFromSettings(readAppSettings(deps.settingsPath()))
  const saveLedger = (l: SkillLedger) => writeAppSetting(deps.settingsPath(), LEDGER_KEY, l)
  // the only non-agent directory installSkill may write to is the one the user just picked
  const pickedSkillDirs = new WeakMap<WebContents, string>()
  const vouchedSkillDirs = (sender: WebContents): string[] => [
    ...detectAgents().map((a) => a.skillsDir),
    ...(pickedSkillDirs.has(sender) ? [pickedSkillDirs.get(sender)!] : []),
  ]
  const stateOf = (skillsDir: string): SkillInstallState =>
    readInstallState(skillsDir, bundled(), ledger())

  ipcMain.handle(INTEGRATIONS_CHANNELS.status, (event): IntegrationsStatus => {
    assertAccess(event)
    const launcher = join(deps.cliDir, process.platform === 'win32' ? 'nawa.cmd' : 'nawa')
    const cliBase = {
      ...inspectCliLink({ launcher }),
      launcherDir: deps.cliDir,
      ephemeral: app.isPackaged && isEphemeralInstall(process.resourcesPath, process.env),
      version: cliVersion(deps.cliPackageJson),
    }
    let skill: BundledSkill
    try {
      skill = bundled()
    } catch (error) {
      // A missing bundled SKILL.md must not break unrelated flows (opening a
      // document triggers a status probe); report it as a version-less skill.
      console.error(
        `[integrations] bundled skill unreadable: ${error instanceof Error ? error.message : String(error)}`,
      )
      return {
        cli: cliBase,
        skillVersion: '',
        skillNeedsCli: '',
        agents: detectAgents().map((a) => ({
          ...a,
          state: {
            status: 'missing',
            path: join(a.skillsDir, 'nawa', 'SKILL.md'),
          } as SkillInstallState,
        })),
      }
    }
    const l = ledger()
    return {
      cli: cliBase,
      skillVersion: skill.version,
      skillNeedsCli: /^\s+cli:\s*['"]?>=\s*(\d+\.\d+\.\d+)/m.exec(skill.text)?.[1] ?? '',
      agents: detectAgents().map((a) => ({ ...a, state: readInstallState(a.skillsDir, skill, l) })),
    }
  })

  ipcMain.handle(
    INTEGRATIONS_CHANNELS.installSkill,
    (event, target: { agentId?: AgentId; dir?: string }): SkillInstallState => {
      assertAccess(event)
      const skillsDir = target.dir ?? agentTarget(target.agentId!)?.skillsDir
      if (!skillsDir) throw new Error('unknown skill target')
      if (target.dir && !isInstallableSkillDir(skillsDir, vouchedSkillDirs(event.sender))) {
        throw new Error('unknown skill target')
      }
      const l = ledger()
      installSkill(skillsDir, bundled(), l)
      saveLedger(l)
      return stateOf(skillsDir)
    },
  )

  ipcMain.handle(
    INTEGRATIONS_CHANNELS.uninstallSkill,
    (event, agentId: AgentId): SkillInstallState => {
      assertAccess(event)
      const target = agentTarget(agentId)
      if (!target) throw new Error('unknown skill target')
      const l = ledger()
      if (uninstallSkill(target.skillsDir, l)) saveLedger(l)
      return stateOf(target.skillsDir)
    },
  )

  // dialog titles come from the renderer, which owns the UI language
  ipcMain.handle(
    INTEGRATIONS_CHANNELS.pickSkillDir,
    async (event, title: string): Promise<string | null> => {
      const win = assertAccess(event)
      const opts: Electron.OpenDialogOptions = {
        title: String(title ?? ''),
        properties: ['openDirectory', 'createDirectory'],
      }
      const r = await dialog.showOpenDialog(win, opts)
      assertAccess(event)
      const picked = r.canceled ? null : (r.filePaths[0] ?? null)
      if (picked) pickedSkillDirs.set(event.sender, picked)
      else pickedSkillDirs.delete(event.sender)
      return picked
    },
  )

  ipcMain.handle(
    INTEGRATIONS_CHANNELS.saveSkillZip,
    async (event, title: string): Promise<string | null> => {
      const win = assertAccess(event)
      const skill = bundled()
      const opts: Electron.SaveDialogOptions = {
        title: String(title ?? ''),
        defaultPath: join(app.getPath('downloads'), `nawa-skill-${skill.version}.zip`),
        filters: [{ name: 'ZIP', extensions: ['zip'] }],
      }
      const r = await dialog.showSaveDialog(win, opts)
      assertAccess(event)
      if (r.canceled || !r.filePath) return null
      const zip = await buildSkillZip(skill)
      assertAccess(event)
      writeFileSync(r.filePath, zip)
      return r.filePath
    },
  )

  ipcMain.handle(INTEGRATIONS_CHANNELS.copyText, (event, text: string): void => {
    assertAccess(event)
    if (typeof text === 'string') clipboard.writeText(text)
  })
}

function cliVersion(packageJson: string): string {
  try {
    return String(JSON.parse(readFileSync(packageJson, 'utf-8')).version ?? '')
  } catch {
    return ''
  }
}
