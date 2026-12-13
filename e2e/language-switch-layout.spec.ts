import { test, expect, type Page, type Locator } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AI_PANEL_SIDE_LABELS } from '../packages/ui/src/strings-ai-panel-side'
import {
  launchShell,
  createNewFile,
  closeAndSaveVideo,
  waitForPageWithUrl,
  screenshotPath,
  closeSettingsPage,
  openSettingsPage,
  type LaunchedApp,
} from './helpers'

type Language = 'en' | 'ar' | 'ja'
const labels = {
  en: { settings: 'Settings', general: 'General', language: 'Language', option: 'English' },
  ar: { settings: 'الإعدادات', general: 'عام', language: 'اللغة', option: 'العربية' },
  ja: { settings: '設定', general: '一般', language: '言語', option: '日本語' },
}

async function switchLanguage(launched: LaunchedApp, from: Language, to: Language) {
  const settingsPage = await openSettingsPage(launched, { section: 'general' })
  await settingsPage.getByRole('button', { name: labels[from].language, exact: true }).click()
  await settingsPage.getByRole('option', { name: labels[to].option, exact: true }).click()
  await expect(launched.page.locator('html')).toHaveAttribute('dir', to === 'ar' ? 'rtl' : 'ltr')
  await closeSettingsPage(launched, settingsPage)
}

async function panelPosition(panel: Locator, content: Locator, side: 'left' | 'right') {
  await expect
    .poll(async () => {
      const chat = (await panel.boundingBox())!,
        file = (await content.boundingBox())!
      return side === 'left' ? chat.x + chat.width <= file.x + 1 : file.x + file.width <= chat.x + 1
    })
    .toBe(true)
}

async function sourcesAboveComposer(editor: Page, panel: Locator, lang: 'en' | 'ar') {
  const button = panel.locator('.chat-source-menu-button:visible')
  await expect(button).toHaveCount(1)
  const source = (await button.boundingBox())!,
    composer = (await panel.locator('.ai-input-box').boundingBox())!
  expect(source.y + source.height).toBeLessThanOrEqual(composer.y + 1)
  expect(source.x).toBeGreaterThanOrEqual(composer.x - 2)
  expect(source.x + source.width).toBeLessThanOrEqual(composer.x + composer.width + 2)
  await button.click()
  const popup = editor.getByRole('region', {
    name: lang === 'ar' ? 'تفاصيل المصدر' : 'Source details',
    exact: true,
  })
  await expect(popup).toBeVisible()
  const bounds = (await popup.boundingBox())!
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(source.y + 1)
  await editor.keyboard.press('Escape')
  await expect(popup).not.toBeVisible()
  await expect(button).toBeFocused()
}

for (const [kind, app] of [
  ['Document', 'docs'],
  ['Spreadsheet', 'sheets'],
  ['Presentation', 'slides'],
  ['PDF', 'pdf'],
  ['Markdown', 'markdown'],
  ['HTML', 'html'],
] as const) {
  test(`${kind} chat mirrors with an open file and preserves its draft, model and width`, async () => {
    const scratch = await mkdtemp(join(tmpdir(), `nawa-language-${app}-`))
    const launched = await launchShell({
      onboardingSeen: true,
      settings: { aiPanelSide: 'right', defaultSaveDir: scratch },
      videoDir: `language-${app}`,
    })
    const { page: shell } = launched
    try {
      await createNewFile(shell, kind)
      const editor = await waitForPageWithUrl(launched.app, `://${app}/`)
      const panel = editor.locator('.nawa-chat-panel'),
        content = editor.locator(app === 'sheets' ? '.sheet-main' : '.app-content'),
        draft = panel.locator('.ai-input-box textarea'),
        model = panel.locator('.nawa-chat-model-label select'),
        handle = panel.locator('.ai-panel-resizer')
      await expect(panel).toBeVisible()
      await panelPosition(panel, content, 'right')
      await expect(panel.locator('.editor-chat-save-status, .nawa-chat-save-state')).toHaveCount(0)
      await panel.locator('.nawa-chat-options-button').click()
      await expect(
        editor.getByRole('menu', { name: 'More chat options', exact: true }),
      ).toBeVisible()
      await expect(editor.locator('.nawa-chat-options-dialog')).toHaveCount(0)
      await editor.keyboard.press('Escape')
      await sourcesAboveComposer(editor, panel, 'en')
      await draft.fill(`Review draft for ${app}\nالعربية 日本語`)
      const selectedModel = await model.inputValue(),
        width = await handle.getAttribute('aria-valuenow')

      await switchLanguage(launched, 'en', 'ar')
      await expect(editor.locator('html')).toHaveAttribute('dir', 'rtl')
      await panelPosition(panel, content, 'left')
      await sourcesAboveComposer(editor, panel, 'ar')
      const sidebar = (await shell.getByTestId('shell-icon-rail').boundingBox())!,
        slot = (await shell.locator('.ex-center').boundingBox())!
      expect(sidebar.x).toBeGreaterThanOrEqual(slot.x + slot.width - 1)
      await expect
        .poll(() =>
          launched.app.evaluate(({ BrowserWindow, WebContentsView }, name) => {
            const view = BrowserWindow.getAllWindows()[0].contentView.children.find(
              (child) =>
                child instanceof WebContentsView &&
                child.webContents.getURL().includes(`://${name}/`),
            )
            return view?.getBounds().x
          }, app),
        )
        .toBeCloseTo(slot.x, 0)
      await expect(draft).toHaveValue(`Review draft for ${app}\nالعربية 日本語`)
      await expect(model).toHaveValue(selectedModel)
      await expect(handle).toHaveAttribute('aria-valuenow', width!)
      const chat = (await panel.boundingBox())!,
        edge = (await handle.boundingBox())!
      // The resize edge sits inside the panel's one-device-pixel divider.
      expect(Math.abs(edge.x + edge.width - chat.x - chat.width)).toBeLessThanOrEqual(1)
      await handle.focus()
      await editor.keyboard.press('ArrowRight')
      await expect(handle).toHaveAttribute('aria-valuenow', String(Number(width) + 10))
      await editor.keyboard.press('ArrowLeft')
      await expect(handle).toHaveAttribute('aria-valuenow', width!)
      if (app === 'docs')
        await expect(editor.locator('.editor-scroll')).toHaveCSS('direction', 'ltr')
      await editor.screenshot({ path: screenshotPath(`language-${app}-arabic-opposite-sidebar`) })
      for (const side of ['right', 'left'] as const) {
        await panel.locator('.nawa-chat-options-button').click()
        await editor
          .getByRole('menuitem', { name: AI_PANEL_SIDE_LABELS.ar[side], exact: true })
          .click()
        await panelPosition(panel, content, side)
      }
      await panel.locator('.ai-panel-collapse').click()
      const rail = editor.locator('.ai-rail, .expand-copilot')
      await expect(rail).toBeVisible()
      await panelPosition(rail, content, 'left')
      await switchLanguage(launched, 'ar', 'ja')
      await expect(editor.locator('html')).toHaveAttribute('dir', 'ltr')
      await panelPosition(rail, content, 'right')
      await rail.click()
      await panelPosition(panel, content, 'right')
      await expect(draft).toHaveValue(`Review draft for ${app}\nالعربية 日本語`)
      await expect(model).toHaveValue(selectedModel)
      await expect(handle).toHaveAttribute('aria-valuenow', width!)
      await switchLanguage(launched, 'ja', 'en')
      await expect(editor.locator('html')).toHaveAttribute('lang', 'en-US')
      await panelPosition(panel, content, 'right')
      await expect(draft).toHaveValue(`Review draft for ${app}\nالعربية 日本語`)
    } finally {
      await closeAndSaveVideo(launched, `language-${app}`)
    }
  })
}
