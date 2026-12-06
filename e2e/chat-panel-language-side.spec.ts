import { test, expect, type Page, type Locator } from '@playwright/test'
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AI_PANEL_SIDE_LABELS } from '../packages/ui/src/strings-ai-panel-side'
import type { ProjectApi } from '../packages/project-store/src/ipc'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl, screenshotPath } from './helpers'

async function language(page: Page, from: 'en' | 'ar', to: 'en' | 'ar') {
  await page
    .getByRole('button', { name: from === 'en' ? 'Settings' : 'الإعدادات', exact: true })
    .click()
  await page
    .locator('.set-nav-item')
    .filter({ hasText: from === 'en' ? 'General' : 'عام' })
    .click()
  await page
    .getByRole('button', { name: from === 'en' ? 'Language' : 'اللغة', exact: true })
    .click()
  await page.getByRole('option', { name: to === 'en' ? 'English' : 'العربية', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('dir', to === 'ar' ? 'rtl' : 'ltr')
  await page.locator('.set-close').click()
}

async function directoryPosition(page: Page, panel: Locator, side: 'left' | 'right') {
  await expect(page.locator('html')).toHaveAttribute('data-ai-panel-side', side)
  const nav = (await page.locator('.ex-navigation').boundingBox())!
  const content = (await page.locator('.ex-center').boundingBox())!
  const chat = (await panel.boundingBox())!
  const rtl = (await page.locator('html').getAttribute('dir')) === 'rtl'
  const physicalSide = rtl ? (side === 'left' ? 'right' : 'left') : side
  expect(rtl ? nav.x > content.x : nav.x < content.x).toBe(true)
  expect(rtl ? nav.x >= chat.x + chat.width : nav.x + nav.width <= chat.x).toBe(true)
  expect(physicalSide === 'left' ? chat.x < content.x : chat.x > content.x).toBe(true)
}

async function resize(page: Page, panel: Locator, side: 'left' | 'right') {
  const rtl = (await page.locator('html').getAttribute('dir')) === 'rtl'
  const physicalSide = rtl ? (side === 'left' ? 'right' : 'left') : side
  const before = (await panel.boundingBox())!.width
  const handle = (await page.locator('.ex-assistant-splitter').boundingBox())!
  const x = handle.x + handle.width / 2
  await page.mouse.move(x, handle.y + 100)
  await page.mouse.down()
  await page.mouse.move(x + (physicalSide === 'left' ? 35 : -35), handle.y + 100, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await panel.boundingBox())!.width).toBeGreaterThan(before + 25)
}

async function directoryPanelAction(page: Page, panel: Locator, name: string) {
  const direct = panel.getByRole('button', { name, exact: true })
  if (await direct.count()) {
    await direct.click()
    return
  }
  await panel.locator('.nawa-workspace-chat-options > .nawa-chat-options-button').click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}

async function sourceMenu(page: Page, panel: Locator, rtl: boolean) {
  const source = panel.locator('.chat-source-menu-button')
  const rect = (await source.boundingBox())!,
    composer = (await panel.locator('.ai-input-box').boundingBox())!
  expect(rect.y + rect.height).toBeLessThanOrEqual(composer.y + 1)
  expect(Math.abs(rect.x + rect.width - composer.x - composer.width)).toBeLessThanOrEqual(2)
  const versions = panel.locator('.chat-composer-versions > .chat-composer-menu-button')
  await expect(versions).toBeVisible()
  const branch = (await versions.boundingBox())!
  expect(branch.x + branch.width).toBeLessThanOrEqual(rect.x)
  expect(Math.abs(branch.y + branch.height / 2 - rect.y - rect.height / 2)).toBeLessThan(2)
  await expect(panel.locator('.chat-session-toolbar select')).toHaveCount(0)
  await versions.click()
  const branchMenu = page.getByRole('menu', {
    name: rtl ? 'إصدارات المحادثة' : 'Conversation versions',
    exact: true,
  })
  await expect(branchMenu).toBeVisible()
  await expect(branchMenu.getByRole('menuitemradio')).toHaveCount(2)
  await expect(branchMenu.locator('[aria-checked="true"]')).toBeFocused()
  expect((await branchMenu.boundingBox())!.y).toBeLessThan(branch.y)
  await page.keyboard.press('Home')
  await expect(branchMenu.getByRole('menuitemradio').first()).toBeFocused()
  await page.keyboard.press('End')
  await expect(branchMenu.getByRole('menuitemradio').last()).toBeFocused()
  await page.screenshot({ path: screenshotPath(`directory-branch-menu-${rtl ? 'ar' : 'en'}`) })
  await page.keyboard.press('Escape')
  await expect(branchMenu).not.toBeVisible()
  await expect(versions).toBeFocused()
  const expand = (await panel.locator('.nawa-workspace-expand').boundingBox())!,
    options = (await panel.locator('.nawa-chat-options-button').boundingBox())!
  expect(rtl ? options.x + options.width <= expand.x : expand.x + expand.width <= options.x).toBe(
    true,
  )
  await source.click()
  const popup = page.getByRole('region', {
    name: rtl ? 'تفاصيل المصدر' : 'Source details',
    exact: true,
  })
  await expect(popup).toBeVisible()
  expect((await popup.boundingBox())!.y).toBeLessThan(rect.y)
  await page.keyboard.press('Escape')
  await expect(popup).not.toBeVisible()
}

async function fileComposerMenus(page: Page, rtl: boolean) {
  const footer = page.locator('.ai-composer .chat-composer-sources'),
    changes = footer.getByRole('button', {
      name: rtl ? 'تغييرات الملفات' : 'File changes',
      exact: true,
    }),
    branch = footer.locator('.chat-composer-versions > button'),
    source = footer.locator('.chat-source-menu-button')
  await expect(changes).toBeVisible()
  const file = (await changes.boundingBox())!,
    version = (await branch.boundingBox())!,
    evidence = (await source.boundingBox())!,
    composer = (await page.locator('.ai-input-box').boundingBox())!
  expect(file.x + file.width).toBeLessThanOrEqual(version.x)
  expect(version.x + version.width).toBeLessThanOrEqual(evidence.x)
  expect(Math.max(file.y + file.height, version.y + version.height)).toBeLessThan(composer.y)
  await expect(page.locator('details.chat-session-source')).toHaveCount(0)
  await changes.click()
  const details = page.getByRole('region', {
    name: rtl ? 'تغييرات الملفات' : 'File changes',
    exact: true,
  })
  await expect(details).toBeVisible()
  await expect(details).toContainText('Updated total to 42')
  expect((await details.boundingBox())!.y).toBeLessThan(file.y)
  await page.screenshot({ path: screenshotPath(`file-changes-menu-${rtl ? 'ar' : 'en'}`) })
  await source.click()
  await expect(details).not.toBeVisible()
  const sources = page.getByRole('region', {
    name: rtl ? 'تفاصيل المصدر' : 'Source details',
    exact: true,
  })
  await expect(sources).toBeVisible()
  const background = await sources.evaluate((element) => getComputedStyle(element).backgroundColor)
  await branch.click()
  await expect(sources).not.toBeVisible()
  const versions = page.getByRole('menu', {
    name: rtl ? 'إصدارات المحادثة' : 'Conversation versions',
    exact: true,
  })
  await expect(versions).toBeVisible()
  await expect(versions).toHaveCSS('background-color', background)
  await expect(versions.getByRole('menuitemradio')).toHaveCount(2)
  await expect(versions.locator('[aria-checked="true"]')).toBeFocused()
  await page.keyboard.press('End')
  await expect(versions.getByRole('menuitemradio').last()).toBeFocused()
  await page.screenshot({ path: screenshotPath(`file-branch-menu-${rtl ? 'ar' : 'en'}`) })
  await page.keyboard.press('Escape')
  await expect(versions).not.toBeVisible()
  await expect(branch).toBeFocused()
}

test('chat positions mirror with language changes and synchronize between directory and file chats', async () => {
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
  try {
    await page.evaluate(async (folder) => {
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
      localStorage.setItem(`nawa.history-active:${folder}`, record.id)
    }, folder)
    await page.getByRole('treeitem', { name: 'Documents', exact: true }).click()
    const row = page.locator('.ex-file-row').filter({ hasText: 'sales.csv' })
    await row.getByRole('checkbox').check()
    await expect(row).toHaveAttribute('aria-selected', 'true')
    const panel = page.locator('.nawa-workspace-control-panel')
    const draft = panel.locator('.ai-input-box textarea')
    const history = page.locator('.ex-quick-nav .nawa-chat-history')
    const model = panel.locator('.nawa-chat-model-control select')
    await draft.fill('مسودة محفوظة عند تغيير اللغة وموقع المحادثة')
    await sourceMenu(page, panel, false)
    const selectedModel = await model.inputValue()
    await history.click()
    await expect(history).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('.nawa-history-panel')).toBeVisible()
    await history.click()
    await directoryPosition(page, panel, 'left')
    await directoryPanelAction(page, panel, AI_PANEL_SIDE_LABELS.en.right)
    await directoryPosition(page, panel, 'right')
    await resize(page, panel, 'right')
    await expect(row).toHaveAttribute('aria-selected', 'true')
    await language(page, 'en', 'ar')
    await expect(row).toHaveAttribute('aria-selected', 'true')
    await directoryPosition(page, panel, 'right')
    await expect(page.locator('.ex-navigation')).toHaveCSS('direction', 'rtl')
    await expect(page.locator('.ex-center')).toHaveCSS('direction', 'rtl')
    await expect(panel).toHaveCSS('direction', 'rtl')
    await expect(panel.locator('.nawa-chat-header')).toHaveCSS('direction', 'rtl')
    await sourceMenu(page, panel, true)
    await panel.locator('.nawa-workspace-chat-options > .nawa-chat-options-button').click()
    const moveRight = page.getByRole('menuitem', {
      name: AI_PANEL_SIDE_LABELS.ar.right,
      exact: true,
    })
    await expect(moveRight).toHaveAttribute('data-tip', AI_PANEL_SIDE_LABELS.ar.right)
    await moveRight.click()
    await directoryPosition(page, panel, 'left')
    await resize(page, panel, 'left')
    await expect(draft).toHaveValue('مسودة محفوظة عند تغيير اللغة وموقع المحادثة')
    await expect(model).toHaveValue(selectedModel)
    await expect(row).toHaveClass(/is-selected/)
    await page.screenshot({ path: screenshotPath('directory-chat-arabic-right') })
    await directoryPanelAction(page, panel, 'توسيع اللوحة')
    await expect(panel).toHaveClass(/is-expanded/)
    expect((await panel.boundingBox())!.x).toBeCloseTo(12, 0)
    await directoryPanelAction(page, panel, AI_PANEL_SIDE_LABELS.ar.left)
    const expanded = (await panel.boundingBox())!
    expect(expanded.x + expanded.width).toBeCloseTo(await page.evaluate(() => innerWidth - 12), 0)
    const titlebar = (await page.locator('.tab-bar').boundingBox())!
    expect(expanded.y).toBeGreaterThan(titlebar.y + titlebar.height)
    await directoryPanelAction(page, panel, 'إرساء اللوحة')
    await directoryPosition(page, panel, 'right')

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
    const fileTab = page.locator('.tab-item').filter({ hasText: 'justify-pagegap-fr.docx' })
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
    const modelSelect = editor.locator('.ai-input-inline .nawa-chat-model-control select'),
      composer = editor.locator('.ai-composer .ai-input-inline')
    await expect(modelSelect).toBeVisible()
    await expect(composer).toBeVisible()
    await expect(editor.locator('.editor-chat-model-row')).toHaveCount(0)
    await expect(editor.locator('.nawa-chat-header')).toHaveCSS('min-height', '44px')
    await expect(composer.locator('textarea')).toHaveCSS('font-size', '14px')
    await expect(composer.locator('.ai-send-btn')).toHaveCSS('border-radius', '50%')
    const modelBounds = (await modelSelect.boundingBox())!,
      capsuleBounds = (await composer.boundingBox())!
    expect(modelBounds.y).toBeGreaterThanOrEqual(capsuleBounds.y)
    expect(modelBounds.y + modelBounds.height).toBeLessThanOrEqual(
      capsuleBounds.y + capsuleBounds.height,
    )
    await expect(modelSelect).toHaveCSS('border-top-width', '0px')
    await expect(modelSelect).toHaveCSS('padding-top', '4px')
    await expect(modelSelect).toHaveCSS('margin-top', '0px')
    await expect(editor.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect
      .poll(async () => editor.evaluate(() => innerWidth))
      .toBeCloseTo((await page.locator('.ex-center').boundingBox())!.width, 0)
    await expect(editor.locator('.ai-panel')).toHaveCSS('direction', 'rtl')
    await expect(editor.locator('.editor-scroll')).toHaveCSS('direction', 'ltr')
    const dock = editor.locator('.ai-dock'),
      content = editor.locator('.app-content')
    expect((await dock.boundingBox())!.x).toBeLessThan((await content.boundingBox())!.x)
    await editor.screenshot({ path: screenshotPath('file-chat-arabic-opposite-sidebar') })
    const fileDraft = editor.locator('.ai-composer textarea')
    await fileDraft.fill('File chat draft survives language and side changes')
    await editor.locator('.nawa-chat-options-button').click()
    await editor.getByRole('menuitem', { name: AI_PANEL_SIDE_LABELS.ar.right, exact: true }).click()
    await expect(editor.locator('.nawa-chat-options-menu')).not.toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-ai-panel-side', 'left')
    expect((await dock.boundingBox())!.x).toBeGreaterThan((await content.boundingBox())!.x)
    await editor.screenshot({ path: screenshotPath('file-chat-arabic-right') })
    await page.locator('.tab-item.tab-home').click()
    await directoryPosition(page, panel, 'left')
    await expect(draft).toHaveValue('مسودة محفوظة عند تغيير اللغة وموقع المحادثة')
    await language(page, 'ar', 'en')
    await directoryPosition(page, panel, 'left')
    await expect(editor.locator('html')).toHaveAttribute('dir', 'ltr')
    await directoryPanelAction(page, panel, AI_PANEL_SIDE_LABELS.en.right)
    await expect(editor.locator('html')).toHaveAttribute('data-ai-panel-side', 'right')
    await page.locator('.tab-item').filter({ hasText: 'justify-pagegap-fr.docx' }).click()
    await fileComposerMenus(editor, false)
    expect((await dock.boundingBox())!.x).toBeGreaterThan((await content.boundingBox())!.x)
    await expect(fileDraft).toHaveValue('File chat draft survives language and side changes')
    const saved = JSON.parse(await readFile(join(userDataDir, 'app-settings.json'), 'utf8'))
    expect(saved.aiPanelSide).toBe('right')
  } finally {
    await closeAndSaveVideo(launched, 'chat-side-language')
  }
  const restarted = await launchShell({
    userDataDir,
    lang: 'ar',
    videoDir: 'chat-side-language-restart',
  })
  try {
    await directoryPosition(
      restarted.page,
      restarted.page.locator('.nawa-workspace-control-panel'),
      'right',
    )
  } finally {
    await closeAndSaveVideo(restarted, 'chat-side-language-restart')
  }
})
