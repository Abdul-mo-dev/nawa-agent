// Modified for Nawa: product branding and upgrade compatibility.
/**
 * Shared launcher for Electron E2E tests.
 *
 * Each test boots the built shell (`apps/shell/out`) against a scratch
 * userData dir (via NAWA_USER_DATA) so runs never touch real settings
 * and never collide with a running install's single-instance lock.
 * Build first: `npm run build:all`.
 */
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import JSZip from 'jszip'
import { LAST_LOCATION_KEY } from '../apps/shell/src/renderer/src/explorer/model'
import type { SettingsTarget } from '../apps/shell/src/shared/settings-window-api'

export const SHELL_DIR = resolve(__dirname, '../apps/shell')
export const ARTIFACTS_DIR = resolve(__dirname, 'artifacts')

const SHELL_MAIN = join(SHELL_DIR, 'out/main/index.js')

interface LaunchOptions {
  /** reuse a previous scratch dir to simulate a second launch */
  userDataDir?: string
  /** UI language override (NAWA_LANG); defaults to English for stable assertions */
  lang?: string
  /** pre-seed app-settings.json with onboardingSeen=true to start at the home screen */
  onboardingSeen?: boolean
  /** extra app-settings.json keys (e.g. defaultSaveDir) written before launch */
  settings?: Record<string, unknown>
  /** subdir of e2e/artifacts to store this launch's video in */
  videoDir: string
  /** absolute document path passed as argv, opened in an editor tab on launch */
  openFile?: string
  /** extra environment variables for the launched app */
  env?: Record<string, string>
}

export interface LaunchedApp {
  app: ElectronApplication
  page: Page
  userDataDir: string
}

/** Open or focus the separate Settings window; explicit targets preserve block deep links. */
export async function openSettingsPage(
  launched: LaunchedApp,
  target?: SettingsTarget,
): Promise<Page> {
  if (target) await launched.page.evaluate((next) => window.nawaSettingsWindow!.open(next), target)
  else await launched.page.getByTestId('shell-destination-settings').click()
  return waitForSettingsPage(launched.app)
}

/** Use the real native close path, including the dirty and busy guards. */
export async function closeSettingsPage(launched: LaunchedApp, page: Page): Promise<void> {
  const handle = await launched.app.browserWindow(page)
  await Promise.all([page.waitForEvent('close'), handle.evaluate((window) => window.close())])
}

/** Also used after an editor's model-settings shortcut creates the native window. */
export async function waitForSettingsPage(
  app: ElectronApplication,
  timeoutMs = 15_000,
): Promise<Page> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    for (const candidate of app.context().pages()) {
      if (candidate.isClosed() || !/#settings(?:\?|$)/.test(candidate.url())) continue
      if (
        await candidate
          .locator('.set-window-host')
          .isVisible()
          .catch(() => false)
      )
        return candidate
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('The separate Settings window did not finish opening')
}

export async function launchShell(options: LaunchOptions): Promise<LaunchedApp> {
  if (!existsSync(SHELL_MAIN)) {
    throw new Error(`Missing build output at ${SHELL_MAIN} — run \`npm run build:all\` first`)
  }
  const userDataDir = options.userDataDir ?? (await mkdtemp(join(tmpdir(), 'nawa-e2e-')))
  const settingsPath = join(userDataDir, 'app-settings.json')
  if (options.onboardingSeen || options.settings || !existsSync(settingsPath)) {
    await writeFile(
      settingsPath,
      JSON.stringify({
        // The desktop default points to Documents even with an isolated userData.
        // Keep silently created documents in this test's scratch profile too.
        defaultSaveDir: join(userDataDir, 'Nawa'),
        ...(options.onboardingSeen ? { onboardingSeen: true } : {}),
        ...options.settings,
      }),
    )
  }
  const require = createRequire(join(SHELL_DIR, 'package.json'))
  const packagedExecutable = process.env.NAWA_TEST_EXECUTABLE
  const executablePath = packagedExecutable ?? (require('electron') as unknown as string)
  // ELECTRON_RUN_AS_NODE (set by VS Code/CI hosts) would boot Electron as
  // plain Node with no windows — strip it so the app always starts as an app
  const { ELECTRON_RUN_AS_NODE: _electronRunAsNode, ...hostEnv } = process.env
  // Linux CI runners restrict unprivileged user namespaces (no usable SUID
  // sandbox) and run under xvfb without GPU — without these the window opens
  // but the renderer never loads. The suite drives trusted local builds only.
  // Switches go before the app path so Chromium is guaranteed to consume them
  // and they never leak into the argv the app parses for documents to open.
  const args: string[] = []
  if (process.platform === 'linux') args.push('--no-sandbox', '--disable-gpu')
  if (!packagedExecutable) args.push(SHELL_DIR)
  if (options.openFile) args.push(options.openFile)
  const app = await electron.launch({
    executablePath,
    args,
    env: {
      ...hostEnv,
      NAWA_USER_DATA: userDataDir,
      NAWA_NO_SPARE_VIEW: '1',
      NAWA_LANG: options.lang ?? 'en',
      ...(options.env ?? {}),
      ...(process.platform === 'linux' ? { ELECTRON_DISABLE_SANDBOX: '1' } : {}),
    },
    // Playwright's Electron screencast wedges the page CDP session on Linux
    // (page.url() stays empty, no lifecycle events, evaluate hangs) — record
    // only where it works
    recordVideo:
      process.platform === 'linux'
        ? undefined
        : {
            dir: join(ARTIFACTS_DIR, options.videoDir),
            size: { width: 1280, height: 800 },
          },
  })
  const page = await waitForShellPage(app)
  return { app, page, userDataDir }
}

/**
 * Playwright can attach to the Electron window mid-navigation and miss the
 * load lifecycle events entirely (Linux timing) — waitForLoadState then hangs
 * on a page that is actually loaded. Polling through evaluate uses the live
 * CDP session instead of the missed events. Opening a document at startup can
 * attach the editor before the shell. Only the shell exposes the tabs API.
 */
async function waitForShellPage(app: ElectronApplication, timeoutMs = 30_000): Promise<Page> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    for (const page of app.context().pages()) {
      const ready = await page
        .evaluate(
          () =>
            'aiOfficeTabs' in window &&
            window.location.href !== 'about:blank' &&
            document.readyState !== 'loading',
        )
        .catch(() => false)
      if (ready) return page
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  // process list tells renderer-spawn failures apart from slow loads
  const diag = await app
    .evaluate(({ app: electronApp, BrowserWindow }) => ({
      processes: electronApp.getAppMetrics().map((m) => m.type),
      contents: BrowserWindow.getAllWindows().map((w) => w.webContents.getURL()),
    }))
    .catch((e) => String(e))
  throw new Error(`Shell window never loaded (diag: ${JSON.stringify(diag)})`)
}

/**
 * Close the app and return the recorded video path for the given page.
 *
 * Open editor tabs trigger a native Save/Don't Save/Cancel dialog on close,
 * which would block app.close() forever — stub the dialog to answer
 * "Don't Save" (button index 1) so shutdown stays unattended. If close still
 * hangs, force-kill the process after 20s and wait for close to finish.
 */
export async function closeAndSaveVideo(
  launched: LaunchedApp,
  name: string,
): Promise<string | undefined> {
  const video = launched.page.video()
  await launched.app
    .evaluate(({ dialog, BrowserWindow }) => {
      dialog.showMessageBox = (async () => ({
        response: 1,
        checkboxChecked: false,
      })) as typeof dialog.showMessageBox
      // These are isolated scratch launches. Tests assert real close/quit guards
      // before teardown; intentionally dirty forms must not hold test cleanup.
      for (const window of BrowserWindow.getAllWindows()) {
        if (/#settings(?:\?|$)/.test(window.webContents.getURL())) window.destroy()
      }
    })
    .catch(() => {})
  const child = launched.app.process()
  const killTimer = setTimeout(() => {
    // SIGTERM can enter Electron's graceful quit path and leave it alive.
    // child.killed only means a signal was sent, not that the process exited.
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }, 20_000)
  try {
    await launched.app.close()
  } finally {
    clearTimeout(killTimer)
  }
  if (!video) return undefined
  const target = join(ARTIFACTS_DIR, 'videos', `${name}.webm`)
  try {
    await video.saveAs(target)
    return target
  } catch {
    return undefined
  }
}

export function screenshotPath(name: string): string {
  return join(ARTIFACTS_DIR, 'screenshots', `${name}.png`)
}

/** Create through the public native command, retaining the browsed folder as the save target. */
export async function createNewFile(
  page: Page,
  kind: 'Document' | 'Spreadsheet' | 'Presentation' | 'PDF' | 'Markdown' | 'HTML',
): Promise<void> {
  const methods = {
    Document: 'newDoc',
    Spreadsheet: 'newSheet',
    Presentation: 'newSlide',
    PDF: 'newPdf',
    Markdown: 'newMarkdown',
    HTML: 'newHtml',
  } as const
  // File creation remains in the native window menu. These editor fixtures use
  // its preload command because Playwright cannot inspect an OS-native menu.
  await page.evaluate(
    async ({ method, locationKey }) => {
      const location = JSON.parse(localStorage.getItem(locationKey) || 'null')
      const dir =
        location?.kind === 'folder' && typeof location.path === 'string' ? location.path : undefined
      await window.aiOffice[method](dir ? { dir } : undefined)
    },
    { method: methods[kind], locationKey: LAST_LOCATION_KEY },
  )
}

/** Read Office ZIP parts without relying on a platform-specific unzip command. */
export async function zipEntry(archive: string, name: string): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await readFile(archive))
  const entry = zip.file(name)
  if (!entry) throw new Error(`Missing ${name} in ${archive}`)
  return entry.async('nodebuffer')
}

export async function zipText(archive: string, name: string): Promise<string> {
  return (await zipEntry(archive, name)).toString('utf8')
}

export async function zipListing(archive: string): Promise<string> {
  const zip = await JSZip.loadAsync(await readFile(archive))
  return Object.keys(zip.files).join('\n')
}

export async function zipDirectory(source: string, archive: string): Promise<void> {
  const zip = new JSZip()
  const visit = async (dir: string, prefix = ''): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name
      const path = join(dir, entry.name)
      if (entry.isDirectory()) await visit(path, name)
      else if (entry.isFile()) zip.file(name, await readFile(path))
    }
  }
  await visit(source)
  await writeFile(archive, await zip.generateAsync({ type: 'nodebuffer' }))
}

export async function zipAddEntry(archive: string, name: string, data: string): Promise<void> {
  const zip = await JSZip.loadAsync(await readFile(archive))
  zip.file(name, data)
  await writeFile(archive, await zip.generateAsync({ type: 'nodebuffer' }))
}

/**
 * Wait for a page whose URL contains `urlPart` (e.g. an editor WebContentsView).
 * Checks windows that already exist before listening, so it never races the
 * view being created between launch and the first waitForEvent call.
 */
export async function waitForPageWithUrl(
  app: ElectronApplication,
  urlPart: string,
  timeoutMs = 30_000,
): Promise<Page> {
  const deadline = Date.now() + timeoutMs
  const matchesEditor = (url: string) => url.includes(urlPart)
  for (;;) {
    for (const candidate of app.windows()) {
      if (matchesEditor(candidate.url())) return candidate
      // page.url() stays empty when attach raced navigation; ask the document
      const href = await candidate.evaluate(() => window.location.href).catch(() => '')
      if (matchesEditor(href)) return candidate
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new Error(`No window with URL containing "${urlPart}"`)
    await app.waitForEvent('window', { timeout: Math.min(remaining, 1_000) }).catch(() => {})
  }
}
