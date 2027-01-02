import { test, expect, type Page, type Locator } from '@playwright/test'
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AI_PANEL_SIDE_LABELS } from '../packages/ui/src/strings-ai-panel-side'
import type { ProjectApi } from '../packages/project-store/src/ipc'
import {
  launchShell,
  closeAndSaveVideo,
  waitForPageWithUrl,
  screenshotPath,
  type LaunchedApp,
} from './helpers'

async function language(launched: LaunchedApp, from: 'en' | 'ar', to: 'en' | 'ar') {
  const settingsPage = launched.page
  await settingsPage.getByTestId('shell-destination-settings').click()
  await settingsPage.locator('#shell-settings-page [data-section="general"]').click()
  await settingsPage
    .getByRole('button', { name: from === 'en' ? 'Language' : 'اللغة', exact: true })
    .click()
  await settingsPage
    .getByRole('option', { name: to === 'en' ? 'English' : 'العربية', exact: true })
    .click()
  await expect(settingsPage.locator('html')).toHaveAttribute('dir', to === 'ar' ? 'rtl' : 'ltr')
  await expect(launched.page.locator('html')).toHaveAttribute('dir', to === 'ar' ? 'rtl' : 'ltr')
  await settingsPage.locator('#shell-settings-page .set-close').click()
  await expect(settingsPage.locator('#shell-settings-page')).toBeHidden()
}

async function workspacePosition(page: Page, panel: Locator) {
  await expect(panel).toBeVisible()
  const files = page.getByTestId('shell-destination-recent')
  if (!(await page.locator('.ex-browser').isVisible())) await files.click()
  const rail = (await page.getByTestId('shell-icon-rail').boundingBox())!
  const section = (await page.locator('#shell-section-panel').boundingBox())!
  const content = (await page.locator('.nawa-shell-main').boundingBox())!
  const chat = (await panel.boundingBox())!
  const rtl = (await page.locator('html').getAttribute('dir')) === 'rtl'
  expect(rtl ? section.x + section.width : rail.x + rail.width).toBeCloseTo(
    rtl ? rail.x : section.x,
    0,
  )
  expect(
    rtl ? content.x + content.width <= section.x + 1 : section.x + section.width <= content.x + 1,
  ).toBe(true)
  expect(chat.x).toBeCloseTo(content.x, 0)
  expect(chat.width).toBeCloseTo(content.width, 0)
  await expect(panel).toHaveClass(/nawa-main-chat/)
  await expect(panel.locator('.nawa-workspace-expand, .ai-panel-side-button')).toHaveCount(0)
}

async function resizeFiles(page: Page) {
  const rtl = (await page.locator('html').getAttribute('dir')) === 'rtl'
  const panel = page.locator('#shell-section-panel')
  const before = (await panel.boundingBox())!.width
  const handle = (await page.locator('.nawa-section-splitter').boundingBox())!
  const x = handle.x + handle.width / 2
  await page.mouse.move(x, handle.y + 100)
  await page.mouse.down()
  await page.mouse.move(x + (rtl ? -35 : 35), handle.y + 100, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await panel.boundingBox())!.width).toBeGreaterThan(before + 25)
}

async function filePosition(editor: Page, side: 'left' | 'right') {
  await expect(editor.locator('html')).toHaveAttribute('data-ai-panel-side', side)
  const rtl = (await editor.locator('html').getAttribute('dir')) === 'rtl'
  const physicalSide = rtl ? (side === 'left' ? 'right' : 'left') : side
  await expect
    .poll(async () => {
      const dock = (await editor.locator('.ai-dock').boundingBox())!
      const content = (await editor.locator('.app-content').boundingBox())!
      return (
        content.width >= 239 &&
        (physicalSide === 'left'
          ? dock.x + dock.width <= content.x + 1
          : content.x + content.width <= dock.x + 1)
      )
    })
    .toBe(true)
  await expect
    .poll(() => editor.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    .toBe(true)
}

async function resizeFileChat(editor: Page, side: 'left' | 'right') {
  const rtl = (await editor.locator('html').getAttribute('dir')) === 'rtl'
  const physicalSide = rtl ? (side === 'left' ? 'right' : 'left') : side
  const panel = editor.locator('.ai-dock')
  const before = (await panel.boundingBox())!.width
  const handle = (await editor.locator('.ai-panel-resizer').boundingBox())!
  const x = handle.x + handle.width / 2
  await editor.mouse.move(x, handle.y + 80)
  await editor.mouse.down()
  await editor.mouse.move(x + (physicalSide === 'left' ? 35 : -35), handle.y + 80, { steps: 5 })
  await editor.mouse.up()
  await expect.poll(async () => (await panel.boundingBox())!.width).toBeGreaterThan(before + 25)
  await filePosition(editor, side)
  return (await panel.boundingBox())!.width
}

async function sourceMenu(page: Page, panel: Locator, rtl: boolean) {
  const source = panel.locator('.nawa-composer-toolbar .nawa-composer-add')
  const toolbar = panel.locator('.nawa-composer-toolbar')
  await expect(toolbar.locator('.nawa-chat-model-control select')).toBeVisible()
  await expect(panel.locator('.chat-session-toolbar select')).toHaveCount(0)
  await expect(source).toBeVisible()
  const bounds = (await toolbar.boundingBox())!
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(
    (await panel.locator('.ai-input-box').boundingBox())!.y + 1,
  )
  await source.click()
  const popup = panel.locator('.nawa-chat-context-menu')
  await expect(popup).toBeVisible()
  await expect(popup.locator('.nawa-context-details summary')).toHaveText(
    rtl ? 'إدارة السياق' : 'Manage context',
  )
  await page.keyboard.press('Escape')
  await expect(source).toBeFocused()
  await checkVersionMenu(page, panel, rtl, false)
}

async function checkVersionMenu(page: Page, panel: Locator, rtl: boolean, file: boolean) {
  const more = panel.locator('.nawa-chat-options-button')
  await more.click()
  const menu = panel.locator('.nawa-chat-options-menu')
  if (file) {
    const changes = menu.getByRole('menuitem', { name: rtl ? 'تغييرات الملفات' : 'File changes' })
    await changes.click()
    const details = menu.getByRole('group', { name: rtl ? 'تغييرات الملفات' : 'File changes' })
    await expect(details).toContainText('Updated total to 42')
    await page.screenshot({ path: screenshotPath(`file-changes-menu-${rtl ? 'ar' : 'en'}`) })
    await changes.click()
  }
  const label = rtl ? 'إصدارات المحادثة' : 'Conversation versions'
  const branch = menu.getByRole('menuitem', { name: label })
  await branch.click()
  const versions = menu.getByRole('group', { name: label })
  await expect(versions.getByRole('menuitemradio')).toHaveCount(2)
  await expect(versions.locator('[aria-checked="true"]')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(versions.getByRole('menuitemradio').first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(versions.getByRole('menuitemradio').last()).toBeFocused()
  await page.screenshot({
    path: screenshotPath(`${file ? 'file' : 'directory'}-branch-menu-${rtl ? 'ar' : 'en'}`),
  })
  await page.keyboard.press('Escape')
  await expect(menu).not.toBeVisible()
  await expect(more).toBeFocused()
}

async function fileComposerMenus(page: Page, rtl: boolean) {
  const panel = page.locator('.nawa-chat-panel')
  const source = panel.locator('.nawa-composer-toolbar .nawa-composer-add')
  await source.click()
  await expect(panel.locator('.nawa-context-details summary')).toHaveText(
    rtl ? 'إدارة السياق' : 'Manage context',
  )
  await page.keyboard.press('Escape')
  await checkVersionMenu(page, panel, rtl, true)
}

test('main chat and Files mirror with language while native file-chat placement and width persist', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nawa-chat-side-language-'))
  const folder = join(scratch, 'Documents'),
    userDataDir = join(scratch, 'state')
  await mkdir(folder)
  await mkdir(userDataDir)
  await writeFile(join(folder, 'sales.csv'), 'product,amount\nA,10\nB,20\n')
  await writeFile(
    join(userDataDir, 'workspace-folders.json'),
    JSON.stringify({ version: 1, roots: [folder] }),
  )
  const launched = await launchShell({
    userDataDir,
    onboardingSeen: true,
    videoDir: 'chat-side-language',
  })
  const { page } = launched
  const fixture = join(__dirname, 'assets/justify-pagegap-fr.docx')
  let fileChatWidth: number
  try {
    const conversationId = await page.evaluate(async (folder) => {
      const record = await window.nawaHistory.create({ folder, folderName: 'Documents' })
      await window.nawaHistory.save({
        ...record,
        messages: [
          { id: 'q1', role: 'user', text: 'Review sales.', createdAt: 1 },
          { id: 'a1', role: 'assistant', text: 'Sales review.', createdAt: 2 },
          { id: 'q2', role: 'user', text: 'Show details.', createdAt: 3 },
          { id: 'a2', role: 'assistant', text: 'Sales details.', createdAt: 4 },
        ],
      })
      const saved = await window.nawaHistory.get(record.id)
      await window.nawaHistory.revise({
        id: saved.id,
        revision: saved.revision,
        messageId: 'a2',
        kind: 'delete',
      })
      return record.id
    }, folder)
    // Browsing Files keeps the active chat. Open the seeded chat through History.
    await page.getByTestId('shell-destination-history').click()
    await page.locator('.nawa-history-open[data-conversation-id="' + conversationId + '"]').click()
    await expect(page.locator('.nawa-main-chat')).toContainText('Review sales.')
    const files = page.getByTestId('shell-destination-recent')
    if (!(await page.locator('.ex-browser').isVisible())) await files.click()
    await page.getByRole('treeitem', { name: 'Documents', exact: true }).click()
    const row = page.getByRole('treeitem', { name: 'sales.csv', exact: true })
    await row.getByRole('checkbox').check()
    await expect(row).toHaveAttribute('aria-selected', 'true')
    const panel = page.locator('.nawa-shell-main .nawa-main-chat')
    const draft = panel.locator('.ai-input-box textarea')
    const textarea = await draft.elementHandle()
    const history = page.getByTestId('shell-destination-history')
    const model = panel.locator('.nawa-composer-toolbar .nawa-chat-model-control select')
    await draft.fill('مسودة محفوظة عند تغيير اللغة وموقع المحادثة')
    await sourceMenu(page, panel, false)
    const selectedModel = await model.inputValue()
    const beforeHistory = await page.locator('.nawa-shell-main').boundingBox()
    await history.click()
    await expect(history).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('.nawa-history-panel')).toBeVisible()
    expect(await page.locator('.nawa-shell-main').boundingBox()).toEqual(beforeHistory)
    await page.keyboard.press('Escape')
    await expect(history).toBeFocused()
    await workspacePosition(page, panel)
    await resizeFiles(page)
    await expect(row).toHaveAttribute('aria-selected', 'true')
    await language(launched, 'en', 'ar')
    await workspacePosition(page, panel)
    await expect(row).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('#shell-section-panel')).toHaveCSS('direction', 'rtl')
    await expect(page.locator('.nawa-shell-main')).toHaveCSS('direction', 'rtl')
    await expect(panel).toHaveCSS('direction', 'rtl')
    await expect(panel.locator('.nawa-chat-header')).toHaveCSS('direction', 'rtl')
    await sourceMenu(page, panel, true)
    await resizeFiles(page)
    await workspacePosition(page, panel)
    await expect(draft).toHaveValue('مسودة محفوظة عند تغيير اللغة وموقع المحادثة')
    await expect(model).toHaveValue(selectedModel)
    expect(await textarea!.evaluate((node) => node.isConnected)).toBe(true)
    const sharedComposerStyle = await panel.locator('.ai-input-box').evaluate((node) => ({
      borderRadius: getComputedStyle(node).borderRadius,
      textSize: getComputedStyle(node.querySelector('textarea')!).fontSize,
      sendRadius: getComputedStyle(node.querySelector('.ai-send-btn')!).borderRadius,
    }))
    await page.screenshot({ path: screenshotPath('main-chat-arabic-files') })

    await page.evaluate((path) => window.aiOffice.openPath(path), fixture)
    let editor = await waitForPageWithUrl(launched.app, '://docs/')
    await expect(editor.locator('.ProseMirror').first()).toBeVisible()
    await expect(editor.locator('.ProseMirror').first()).not.toBeEmpty()
    await editor.evaluate(async (filePath) => {
      const api = (window as unknown as { projectApi: ProjectApi }).projectApi,
        ids = await api.resolveChat({ filePath }),
        stored = await api.loadManagedConversation!(ids),
        messages = [
          { id: 'q', role: 'user', text: 'Update the total.' },
          { id: 'a', role: 'assistant', text: 'Updated total to 42.' },
        ]
      await api.saveManagedConversation!({
        ...ids,
        revision: stored?.revision ?? 0,
        state: {
          schema: 1,
          revision: ((stored?.state as { revision: number } | undefined)?.revision ?? 0) + 1,
          active: 'file-menu-review',
          chats: [
            {
              id: 'file-menu-review',
              title: 'File menu review',
              active: 'original',
              actions: [{ id: 'edit-total', summary: 'Updated total to 42' }],
              versions: [
                { id: 'original', label: 'Original', messages, draft: '' },
                {
                  id: 'regenerated',
                  label: 'Regenerated',
                  parent: 'original',
                  messages,
                  draft: '',
                },
              ],
            },
          ],
        },
      })
    }, fixture)
    const fileTab = page.getByRole('tab', { name: 'justify-pagegap-fr.docx', exact: true })
    await fileTab.locator('.tab-close').click()
    await expect(fileTab).toHaveCount(0)
    await page.evaluate((path) => window.aiOffice.openPath(path), fixture)
    editor = await waitForPageWithUrl(launched.app, '://docs/')
    await expect(editor.locator('.ProseMirror').first()).toBeVisible()
    await expect(editor.locator('.ProseMirror').first()).not.toBeEmpty()
    await fileComposerMenus(editor, true)
    await expect(editor.locator('.nawa-chat-header .nawa-chat-new')).toBeVisible()
    await expect(
      editor.locator('.nawa-chat-header .editor-chat-history-menu-anchor > button'),
    ).toBeVisible()
    await expect(editor.locator('.nawa-chat-header .nawa-chat-conversation')).toHaveCount(0)
    await expect(editor.locator('.nawa-chat-header .nawa-chat-brand')).toHaveCount(0)
    await expect(editor.locator('.nawa-chat-header .editor-chat-header-tools button')).toHaveCount(
      1,
    )
    await expect(editor.locator('.nawa-chat-header .editor-chat-save-status')).toHaveCount(0)
    const modelSelect = editor.locator('.nawa-composer-toolbar .nawa-chat-model-control select'),
      composer = editor.locator('.ai-composer .ai-input-box')
    await expect(modelSelect).toBeVisible()
    await expect(composer).toBeVisible()
    await expect(editor.locator('.editor-chat-model-row')).toHaveCount(0)
    await expect(composer.locator('.nawa-chat-model-control')).toHaveCount(0)
    const toolbarBounds = (await editor
        .locator('.ai-composer .nawa-composer-toolbar')
        .boundingBox())!,
      capsuleBounds = (await composer.boundingBox())!
    expect(toolbarBounds.y + toolbarBounds.height).toBeLessThanOrEqual(capsuleBounds.y + 1)
    expect(
      await composer.evaluate((node) => ({
        borderRadius: getComputedStyle(node).borderRadius,
        textSize: getComputedStyle(node.querySelector('textarea')!).fontSize,
        sendRadius: getComputedStyle(node.querySelector('.ai-send-btn')!).borderRadius,
      })),
    ).toEqual(sharedComposerStyle)
    await expect(editor.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect
      .poll(async () => editor.evaluate(() => innerWidth))
      .toBeCloseTo((await page.locator('.nawa-shell-main').boundingBox())!.width, 0)
    await expect(editor.locator('.ai-panel')).toHaveCSS('direction', 'rtl')
    await expect(editor.locator('.editor-scroll')).toHaveCSS('direction', 'ltr')
    await filePosition(editor, 'left')
    const fileDraft = editor.locator('.ai-composer textarea')
    await fileDraft.fill('File chat draft survives language and side changes')
    await editor.locator('.nawa-chat-options-button').click()
    await editor.getByRole('menuitem', { name: AI_PANEL_SIDE_LABELS.ar.left, exact: true }).click()
    await expect(editor.locator('.nawa-chat-options-menu')).not.toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-ai-panel-side', 'right')
    await filePosition(editor, 'right')
    fileChatWidth = await resizeFileChat(editor, 'right')
    await editor.screenshot({ path: screenshotPath('file-chat-arabic-left') })
    await page.getByTestId('shell-show-chat').click()
    await workspacePosition(page, panel)
    await expect(draft).toHaveValue('مسودة محفوظة عند تغيير اللغة وموقع المحادثة')
    await expect(row).toHaveAttribute('aria-selected', 'true')
    await language(launched, 'ar', 'en')
    await workspacePosition(page, panel)
    await expect(editor.locator('html')).toHaveAttribute('dir', 'ltr')
    await page.getByRole('tab', { name: 'justify-pagegap-fr.docx', exact: true }).click()
    await fileComposerMenus(editor, false)
    await filePosition(editor, 'right')
    await expect
      .poll(async () => (await editor.locator('.ai-dock').boundingBox())!.width)
      .toBeCloseTo(fileChatWidth, 0)
    await expect(fileDraft).toHaveValue('File chat draft survives language and side changes')
    await editor.locator('.nawa-chat-options-button').click()
    await editor.getByRole('menuitem', { name: AI_PANEL_SIDE_LABELS.en.left, exact: true }).click()
    await filePosition(editor, 'left')
    fileChatWidth = await resizeFileChat(editor, 'left')
    await editor.locator('.nawa-chat-options-button').click()
    await editor.getByRole('menuitem', { name: AI_PANEL_SIDE_LABELS.en.right, exact: true }).click()
    await filePosition(editor, 'right')
    await expect(page.locator('html')).toHaveAttribute('data-ai-panel-side', 'right')
    await expect
      .poll(async () => {
        const saved = JSON.parse(await readFile(join(userDataDir, 'app-settings.json'), 'utf8'))
        return saved.aiPanelSide
      })
      .toBe('right')
  } finally {
    await closeAndSaveVideo(launched, 'chat-side-language')
  }
  const restarted = await launchShell({
    userDataDir,
    lang: 'ar',
    videoDir: 'chat-side-language-restart',
    openFile: fixture,
  })
  try {
    await expect(restarted.page.locator('html')).toHaveAttribute('data-ai-panel-side', 'right')
    const editor = await waitForPageWithUrl(restarted.app, '://docs/')
    await expect(editor.locator('.ProseMirror').first()).toBeVisible()
    await expect(editor.locator('html')).toHaveAttribute('dir', 'rtl')
    await filePosition(editor, 'right')
    await expect
      .poll(async () => (await editor.locator('.ai-dock').boundingBox())!.width)
      .toBeCloseTo(fileChatWidth, 0)
    await expect(editor.locator('.ai-composer textarea')).toHaveValue(
      'File chat draft survives language and side changes',
    )
    await restarted.page.getByTestId('shell-show-chat').click()
    await workspacePosition(
      restarted.page,
      restarted.page.locator('.nawa-shell-main .nawa-main-chat'),
    )
  } finally {
    await closeAndSaveVideo(restarted, 'chat-side-language-restart')
  }
})
