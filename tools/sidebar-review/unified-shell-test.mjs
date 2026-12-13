/* global document, window, innerWidth, innerHeight, getComputedStyle */
/** Real renderer regression for the persistent chat, document tree and history popover. */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { createReviewServer } from './server.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const output = path.join(root, '.task/unified-shell-review')
await fs.mkdir(output, { recursive: true })
const server = await createReviewServer()
let browser
let page
const errors = []
const measurements = []
const sections = ['files']
const report = (message) => console.log('PASS ' + message)

try {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  })
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15000)
  page.on('pageerror', (error) => errors.push(error.message))
  const base = server.resolvedUrls.local[0]
  const rail = page.locator('.nawa-shell-rail')
  const panel = page.locator('#shell-section-panel')
  const main = page.locator('.nawa-shell-main')
  const history = page.locator('.nawa-history-panel')
  const destination = (name) => page.getByTestId('shell-destination-' + name)
  const composer = main.getByRole('textbox', { name: 'Message Nawa', exact: true })
  const screenshot = (name) => page.screenshot({ path: path.join(output, name + '.png') })
  const expectSection = async (name) => {
    await expect(panel).toBeVisible()
    await expect(page.locator('#shell-section-panel:visible')).toHaveCount(1)
    for (const id of sections) {
      await expect(destination(id)).toHaveAttribute('aria-expanded', String(id === name))
      await expect(destination(id)).toHaveAttribute('aria-controls', 'shell-section-panel')
    }
    await expect(main).toBeVisible()
  }
  const openSection = async (name) => {
    if ((await destination(name).getAttribute('aria-expanded')) !== 'true')
      await destination(name).click()
    await expectSection(name)
  }
  const closeSection = async (name) => {
    await destination(name).click()
    await expect(panel).toBeHidden()
    await expect(destination(name)).toHaveAttribute('aria-expanded', 'false')
  }
  const openHistory = async () => {
    if ((await destination('history').getAttribute('aria-expanded')) !== 'true')
      await destination('history').click()
    await expect(history).toBeVisible()
    await expect(destination('history')).toHaveAttribute('aria-expanded', 'true')
    const historyBounds = await history.boundingBox()
    const mainBounds = await main.boundingBox()
    assert.ok(Math.abs(historyBounds.y - mainBounds.y) < 1, 'History starts at the main panel top')
    assert.ok(
      Math.abs(historyBounds.height - mainBounds.height) < 1,
      'History fills the main panel height',
    )
    assert.ok(historyBounds.width <= 300, 'History fits within 300px')
  }
  const closeHistory = async () => {
    await destination('history').click()
    await expect(history).toBeHidden()
    await expect(destination('history')).toHaveAttribute('aria-expanded', 'false')
  }
  let settingsPage
  const openSettings = async () => {
    if (!settingsPage || settingsPage.isClosed()) {
      const opened = page.waitForEvent('popup')
      await destination('settings').click()
      settingsPage = await opened
      settingsPage.setDefaultTimeout(15000)
      settingsPage.on('pageerror', (error) => errors.push(error.message))
    } else await destination('settings').click()
    await expect(settingsPage.locator('.set-window-host')).toBeVisible()
    await expect(settingsPage.locator('.set-header')).toHaveCount(0)
    await expect(settingsPage.locator('.set-nav [role="tab"]')).toHaveCount(7)
    await expect(page.locator('.set-panel-host, .set-overlay')).toHaveCount(0)
    return settingsPage
  }
  // The Settings window has no in-page close button: closing goes through
  // the native window close, which the fixture triggers via beforeunload
  // (the same busy/dirty guard the Electron close request drives).
  const requestSettingsClose = async () =>
    settingsPage.evaluate(() => window.dispatchEvent(new Event('beforeunload')))
  const closeSettings = async () => {
    await requestSettingsClose()
    await expect
      .poll(() => settingsPage.isClosed(), { timeout: 1500 })
      .toBe(true)
      .catch(() => settingsPage.close())
    await expect.poll(() => settingsPage.isClosed()).toBe(true)
  }
  const selectSettings = (section) =>
    settingsPage.locator(`[role="tab"][data-section="${section}"]`).click()
  const openSavedModel = async (language = 'en') => {
    await openSettings()
    await selectSettings('aiModel')
    const configure = settingsPage.getByRole('button', {
      name:
        language === 'ar'
          ? 'إعداد المحادثة'
          : language === 'ja'
            ? 'チャットを設定'
            : 'Configure chat',
      exact: true,
    })
    if ((await configure.getAttribute('aria-expanded')) !== 'true') await configure.click()
    const card = settingsPage.locator('.nawa-model-card').first()
    if (!(await card.evaluate((node) => node.open))) await card.locator(':scope > summary').click()
    await expect(card.locator('.nawa-model-readiness')).toBeVisible()
    await expect(card.locator('.nawa-model-readiness [role="status"]')).toHaveText(
      language === 'ar'
        ? 'الوكيل العام: لم يُختبر.'
        : language === 'ja'
          ? '汎用エージェント: 未テストです。'
          : 'General Agent: not tested.',
    )
    await expect(card.locator('.nawa-model-readiness')).toContainText(
      language === 'ar'
        ? 'مساحة العمل: لم يُختبر.'
        : language === 'ja'
          ? 'ワークスペース: 未テストです。'
          : 'Workspace: not tested.',
    )
    return card
  }
  const measure = async (label) => {
    measurements.push(
      await page.evaluate((label) => {
        const box = (selector) => {
          const node = document.querySelector(selector)
          if (!node || !node.getClientRects().length) return null
          const rect = node.getBoundingClientRect()
          return {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            overflow: node.scrollWidth - node.clientWidth,
          }
        }
        return {
          label,
          rail: box('.nawa-shell-rail'),
          panel: box('#shell-section-panel'),
          main: box('.nawa-shell-main'),
          composer: box('.nawa-shell-main .ai-input-box'),
          nativeLayout: window.sidebarFixture.state.editorLayouts.at(-1),
        }
      }, label),
    )
  }
  const expectFits = async (selector) => {
    await expect
      .poll(() =>
        page.locator(selector).evaluate((node) => {
          const rect = node.getBoundingClientRect()
          return (
            rect.width > 0 &&
            rect.height > 0 &&
            rect.left >= -1 &&
            rect.top >= -1 &&
            rect.right <= innerWidth + 1 &&
            rect.bottom <= innerHeight + 1 &&
            node.scrollWidth <= node.clientWidth + 1
          )
        }),
      )
      .toBe(true)
  }

  const expectNativeLayout = async (suspended) => {
    await expect
      .poll(() =>
        page.evaluate((expectedSuspended) => {
          const layout = window.sidebarFixture.state.editorLayouts.at(-1)
          const rect = document.querySelector('.nawa-shell-main').getBoundingClientRect()
          return (
            !!layout &&
            layout.suspended === expectedSuspended &&
            Math.abs(layout.left - rect.left) <= 1 &&
            Math.abs(layout.right - Math.max(0, innerWidth - rect.right)) <= 1 &&
            Math.abs(layout.top - rect.top) <= 1 &&
            Math.abs(layout.bottom - Math.max(0, innerHeight - rect.bottom)) <= 1
          )
        }, suspended),
      )
      .toBe(true)
  }
  const expectWindowBrand = async () => {
    const brand = page.getByTestId('shell-window-brand')
    await expect(brand).toBeVisible()
    await expect(brand).toHaveAttribute('role', 'img')
    await expect(brand).toHaveAttribute('aria-label', 'Nawa')
    await expect(brand.locator('.nawa-icon')).toHaveCount(1)
    const bounds = await brand.boundingBox()
    assert.ok(
      bounds.x >= 0 && bounds.x < 40,
      'Nawa brand stays at the physical left of the window header',
    )
    assert.ok(bounds.y + bounds.height <= (await rail.boundingBox()).y + 1)
    const menuBox = await page.locator('.tab-app-menu-btn').boundingBox()
    assert.ok(Math.abs(menuBox.x - (bounds.x + bounds.width)) < 1, 'App menu stays beside logo')
    await expect(page.getByTestId('shell-show-chat').locator('[data-icon="chat"]')).toHaveCount(1)
    await expect(rail.locator('.nawa-icon')).toHaveCount(0)
  }
  const expectFilesHeader = async () => {
    const actions = panel.locator('.nawa-files-header-actions')
    const buttons = [
      actions.getByTestId('shell-files-filter'),
      actions.locator('[data-file-menu="sort"]'),
      actions.locator('[data-file-menu="options"]'),
      actions.getByTestId('shell-files-add'),
      actions.locator('.nawa-index-selected'),
      actions.getByTestId('shell-files-recent'),
      actions.getByTestId('shell-files-starred'),
    ]
    for (const button of buttons) await expect(button).toBeVisible()
    const direction = await actions.evaluate((node) => getComputedStyle(node).direction)
    for (let i = 1; i < buttons.length; i++) {
      const previous = await buttons[i - 1].boundingBox()
      const current = await buttons[i].boundingBox()
      assert.ok(
        direction === 'rtl'
          ? current.x + current.width <= previous.x + 1
          : previous.x + previous.width <= current.x + 1,
        'Files header places Add and Index before Recent and Starred',
      )
    }
    await expect(panel.locator('.ex-new-button')).toHaveCount(0)
    await expect(
      panel.locator(
        '.nawa-file-filter-row [data-testid="shell-files-add"], .nawa-file-filter-row [data-testid="shell-root-remove"]',
      ),
    ).toHaveCount(0)
    await expectFits('.nawa-files-header-actions')
  }

  await page.goto(base + '?workspace&unified-shell')
  await expect(rail).toBeVisible()
  await expect(panel).toBeHidden()
  await expect(composer).toBeVisible()
  assert.equal(Math.round((await rail.boundingBox()).width), 60)
  for (const name of sections) {
    await expect(destination(name)).toBeVisible()
    assert.ok(await destination(name).getAttribute('aria-label'))
    assert.ok(await destination(name).getAttribute('title'))
  }
  await expect(destination('agent')).toHaveCount(0)
  await expect(destination('home')).toHaveCount(0)
  await expect(page.locator('.tab-home')).toHaveCount(0)
  await expect(page.locator('.tab-document')).toHaveCount(0)
  await expect(destination('history')).toBeVisible()
  await expect(destination('search')).toHaveCount(0)
  await expect(page.locator('.ex-workspace-search')).toHaveCount(0)
  await expectWindowBrand()
  report('Startup has a 60px icon rail, a main conversation, and no open section')
  report(
    'Nawa branding stays in the window header; Chat uses one speech-bubble destination and document tabs show filenames',
  )
  await screenshot('desktop-chat')

  await page.evaluate(() => localStorage.setItem('nawa.shell.panel.v1', 'settings'))
  await page.reload()
  await expect(panel).toBeHidden()
  await openSettings()
  await expect(destination('settings')).not.toHaveAttribute('aria-controls', 'shell-section-panel')
  await expect(settingsPage.locator('[role="tab"][data-section="general"]')).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await selectSettings('about')
  const settingsBeforeReload = settingsPage
  await page.reload()
  await openSettings()
  assert.equal(settingsPage, settingsBeforeReload)
  await expect(settingsPage.locator('[role="tab"][data-section="about"]')).toHaveAttribute(
    'aria-selected',
    'true',
  )
  assert.equal(page.context().pages().length, 2)
  await closeSettings()
  report(
    'Settings opens a separate seven-tab window, reuses it after workspace reload, and retires the old sidebar preference',
  )

  await openSection('files')
  await expect(panel.getByRole('tree')).toHaveCount(1)
  await expect(
    panel.getByRole('treeitem', { name: 'Reference library', exact: true }),
  ).toBeVisible()
  await expect(panel.getByRole('treeitem', { name: 'handbook.md', exact: true })).toBeVisible()
  await expect(panel.getByRole('treeitem', { name: 'notes.txt', exact: true })).toBeVisible()
  await expect(panel.locator('.ex-file-list')).toHaveCount(0)
  await expect(panel.locator('.nawa-files-tree-view')).toBeVisible()
  await expect(panel.locator('.nawa-files-collection-view')).toBeHidden()
  await expect(panel.locator('[role="tablist"], .nawa-files-roots, .ex-address-input')).toHaveCount(
    0,
  )
  await expect(panel.getByText('Workspace folders', { exact: true })).toHaveCount(0)
  await expectFilesHeader()
  const filesFilter = page.locator('#shell-file-filter')
  await expect(panel.locator('.nawa-file-filter-row')).toHaveCount(0)
  await expect(filesFilter).toBeHidden()
  const rootCheck = panel
    .getByRole('treeitem', { name: 'Quarterly reports', exact: true })
    .getByRole('checkbox')
  await rootCheck.check()
  await expect(panel.locator('.ex-selection-bar')).toHaveText('8 selected')
  await expect(panel.locator('.ex-selection-bar button')).toHaveCount(0)
  const childCheck = panel
    .getByRole('treeitem', { name: 'notes.txt', exact: true })
    .getByRole('checkbox')
  await childCheck.uncheck()
  await expect(rootCheck).toHaveJSProperty('indeterminate', true)
  await childCheck.check()
  await expect(rootCheck).toBeChecked()
  await rootCheck.uncheck()
  await expect(panel.locator('.ex-selection-bar')).toHaveText('0 selected')
  await expect(panel.getByTestId('shell-root-remove')).toHaveCount(2)
  for (const remove of await panel.getByTestId('shell-root-remove').all()) {
    assert.equal(await remove.locator('..').getAttribute('aria-level'), '1')
    const rowBounds = await remove.locator('..').boundingBox()
    const removeBounds = await remove.boundingBox()
    assert.ok(removeBounds.x >= rowBounds.x + rowBounds.width - 40)
  }
  await panel.getByRole('treeitem', { name: 'Archive', exact: true }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(
    panel.getByRole('treeitem', { name: 'archive-notes.txt', exact: true }),
  ).toBeVisible()
  await panel.getByRole('treeitem', { name: 'Reference library', exact: true }).click()
  await expect(panel.getByRole('treeitem', { name: 'handbook.md', exact: true })).toBeVisible()
  await expect(panel.locator('.ex-file-list')).toHaveCount(0)
  await panel.getByRole('treeitem', { name: 'Quarterly reports', exact: true }).click()
  const note = panel.getByRole('treeitem', { name: 'notes.txt', exact: true })
  await note.getByRole('checkbox').check()
  await expect(note).toHaveAttribute('aria-selected', 'true')
  await expect(rootCheck).toHaveJSProperty('indeterminate', true)
  await panel.getByTestId('shell-files-filter').click()
  await expect(filesFilter).toBeFocused()
  const filterBox = await filesFilter.boundingBox()
  const panelBox = await panel.boundingBox()
  assert.ok(filterBox.x >= panelBox.x + panelBox.width)
  await filesFilter.fill('revenue')
  for (const key of ['Enter', 'Escape']) {
    await filesFilter.dispatchEvent('keydown', { key, isComposing: true })
    await expect(filesFilter).toBeFocused()
    await expect(filesFilter).toHaveValue('revenue')
  }
  await screenshot('desktop-filter')
  await expect(panel.locator('[role="treeitem"][data-kind="file"]')).toHaveCount(1)
  await expect(panel.getByRole('treeitem', { name: 'revenue.xlsx', exact: true })).toBeVisible()
  await filesFilter.press('Escape')
  await expect(filesFilter).toBeHidden()
  await note.getByRole('checkbox').check()
  const revenue = panel.getByRole('treeitem', { name: 'revenue.xlsx', exact: true })
  const noteBadges = note.locator('.nawa-file-status')
  const revenueBadges = revenue.locator('.nawa-file-status')
  await expect(noteBadges).toHaveCount(1)
  await expect(revenueBadges).toHaveCount(2)
  const noteIndex = await noteBadges.boundingBox()
  const revenueIndex = await revenueBadges.first().boundingBox()
  assert.ok(
    Math.abs(noteIndex.x - revenueIndex.x) < 1,
    'The indexing icon stays in the same column when analysis is unavailable',
  )
  await revenue.getByRole('checkbox').check()
  await panel.getByRole('button', { name: 'Index selected files', exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => window.sidebarFixture.state.indexRequests.length))
    .toBe(1)
  assert.deepEqual(
    await page.evaluate(() => [...window.sidebarFixture.state.indexRequests[0].paths].sort()),
    [
      'C:\\Review workspace\\Quarterly reports\\notes.txt',
      'C:\\Review workspace\\Quarterly reports\\revenue.xlsx',
    ],
    'Indexing receives exactly the checked documents from the tree',
  )
  await revenue.getByRole('checkbox').uncheck()
  await note.getByRole('checkbox').uncheck()
  const handbook = panel.getByRole('treeitem', { name: 'handbook.md', exact: true })
  await handbook.getByRole('checkbox').check()
  await panel.getByRole('button', { name: 'Index selected files', exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => window.sidebarFixture.state.indexRequests.length))
    .toBe(2)
  assert.deepEqual(
    await page.evaluate(() => {
      const request = window.sidebarFixture.state.indexRequests.at(-1)
      return { folder: request.folder, paths: request.paths }
    }),
    {
      folder: 'C:\\Review workspace\\Reference library',
      paths: ['C:\\Review workspace\\Reference library\\handbook.md'],
    },
    'Indexing uses the checked document parent even while another folder is the current location',
  )
  await note.getByRole('checkbox').check()
  await expect(
    panel.getByRole('button', { name: 'Index selected files', exact: true }),
  ).toBeDisabled()
  await handbook.getByRole('checkbox').uncheck()
  await expect(
    panel.getByRole('button', { name: 'Index selected files', exact: true }),
  ).toBeEnabled()
  for (const collection of ['recent', 'starred']) {
    await panel.getByTestId('shell-files-' + collection).click()
    await expect(panel.locator('.nawa-files-collection-view')).toBeVisible()
    await expect(panel.locator('.nawa-files-tree-view')).toBeHidden()
    await expect(panel.getByRole('tree')).toHaveCount(0)
    await expectFilesHeader()
    await panel.getByTestId('shell-files-' + collection).click()
    await expect(panel.locator('.nawa-files-tree-view')).toBeVisible()
    await expect(panel.locator('.nawa-files-collection-view')).toBeHidden()
  }
  await panel.getByTestId('shell-files-add').click()
  const addedRoot = panel.getByRole('treeitem', { name: 'Added workspace', exact: true })
  await expect(addedRoot).toBeVisible()
  await expect(panel.getByTestId('shell-root-remove')).toHaveCount(3)
  await addedRoot.getByTestId('shell-root-remove').click()
  const removeRoot = page.getByRole('dialog', {
    name: 'Remove this workspace folder?',
    exact: true,
  })
  await expect(removeRoot).toBeVisible()
  await removeRoot.getByRole('button', { name: 'Remove workspace folder', exact: true }).click()
  await expect(removeRoot).toHaveCount(0)
  await expect(addedRoot).toHaveCount(0)
  await expect(panel.getByTestId('shell-root-remove')).toHaveCount(2)
  assert.deepEqual(
    await page.evaluate(() => ({
      added: window.sidebarFixture.state.addFolderRequests,
      removed: window.sidebarFixture.state.removedWorkspaceRoots,
      deletedFiles: window.sidebarFixture.state.deletedFiles,
      deletedFolders: window.sidebarFixture.state.deletedFolders,
    })),
    {
      added: 1,
      removed: ['C:\\Review workspace\\Added workspace'],
      deletedFiles: [],
      deletedFolders: [],
    },
    'Removing a root unregisters that workspace without deleting files or folders',
  )
  await expect(
    panel.getByRole('treeitem', { name: 'Reference library', exact: true }),
  ).toBeVisible()
  await panel.getByRole('treeitem', { name: 'Quarterly reports', exact: true }).click()
  await note.getByRole('checkbox').check()
  await expect(note).toHaveAttribute('aria-selected', 'true')
  const locationButton = panel.locator('[data-file-menu="location"]')
  await locationButton.click()
  await expect(page.getByRole('menuitem', { name: 'Files', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.ex-menu')).toHaveCount(0)
  const treeBounds = await panel.locator('.nawa-files-tree-view').boundingBox()
  const selectionBounds = await panel.locator('.ex-selection-bar').boundingBox()
  assert.ok(treeBounds.y + treeBounds.height <= selectionBounds.y + 1)
  assert.ok(treeBounds.y - (await panel.boundingBox()).y < 100)
  await screenshot('desktop-files-selected')
  await note.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Rename F2', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Copy Ctrl+C', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.ex-menu')).toHaveCount(0)
  report(
    'Files uses one document tree with selection and context actions, a single filter, and ordered header shortcuts',
  )
  report(
    'Each root has its own trailing Remove action; adding and unregistering a root preserves documents',
  )
  const draft = 'Keep this conversation draft while browsing every section.'
  await composer.fill(draft)
  const textarea = await composer.elementHandle()
  const expectDraft = async () => {
    await expect(composer).toHaveValue(draft)
    assert.equal(
      await textarea.evaluate(
        (node) => node.isConnected && document.querySelector('.nawa-shell-main')?.contains(node),
      ),
      true,
      'Switching sections must preserve the mounted composer',
    )
  }
  for (const name of sections) {
    await openSection(name)
    await expectDraft()
    await closeSection(name)
    await expectDraft()
  }
  report('Files toggles its adjacent panel without remounting chat')

  await openSection('files')
  await destination('files').focus()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(destination('files')).toBeFocused()
  await expectDraft()
  report('Escape closes the open section when keyboard focus is on its rail icon')

  await openSection('files')
  await expect(note).toHaveAttribute('aria-selected', 'true')
  await openSettings()
  await expectSection('files')
  await closeSettings()
  await expect(note).toHaveAttribute('aria-selected', 'true')
  await expectDraft()
  await destination('files').focus()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(destination('files')).toBeFocused()
  report('File selection survives section changes, and the removed Search surface is absent')

  const mainBeforeHistory = await main.boundingBox()
  await openHistory()
  const historyBox = await history.boundingBox()
  const rowsBox = await history.locator('.nawa-history-rows').boundingBox()
  assert.ok(
    Math.abs(rowsBox.x + rowsBox.width - historyBox.x - historyBox.width) <= 1,
    'Scrollbar reaches history edge',
  )
  await expect(history.locator('.nawa-history-open')).not.toHaveCount(0)
  await expect(panel).toBeHidden()
  assert.deepEqual(await main.boundingBox(), mainBeforeHistory)
  await expect(main.locator('.nawa-chat-history')).toHaveCount(0)
  await expectDraft()
  for (const [status, label] of [
    ['running', 'Response in progress'],
    ['waiting', 'Approval needed'],
    ['saving', 'Saving conversation'],
    ['save-failed', 'Save needs attention'],
  ]) {
    await page.evaluate((status) => window.sidebarFixture.setAgentHistoryStatus(status), status)
    await expect(history.locator('[data-conversation-id="fixture-agent-result"]')).toContainText(
      label,
    )
    await expect(page.locator('.nawa-history-panel')).toHaveCount(1)
  }
  await screenshot('desktop-history')
  await page.evaluate(() => window.sidebarFixture.setAgentHistoryStatus(undefined))
  await page.keyboard.press('Escape')
  await expect(history).toBeHidden()
  await expect(destination('history')).toBeFocused()
  await openHistory()
  await closeHistory()
  report('History opens as a popover without resizing chat and restores rail focus on Escape')
  report('History shows running, approval, saving, and save-failure labels')

  await openHistory()
  await expect(history.locator('select')).toHaveCount(0)
  const filterTrigger = history.getByRole('button', { name: 'History filters', exact: true })
  await filterTrigger.click()
  const filterMenu = page.getByRole('menu', { name: 'History filters', exact: true })
  for (const category of ['Mode', 'Status', 'Folder'])
    await expect(filterMenu.getByRole('group', { name: category, exact: true })).toBeVisible()
  const filterOption = (group, value) =>
    filterMenu.locator(`[data-filter-group="${group}"][data-filter-value="${value}"]`)
  await filterOption('mode', 'agent').click()
  await filterOption('status', 'archived').click()
  const selectedFolderFilter = filterMenu.getByRole('menuitemradio', {
    name: 'Quarterly reports',
    exact: true,
  })
  await selectedFolderFilter.click()
  await expect(selectedFolderFilter).toHaveAttribute('aria-checked', 'true')
  for (const [group, value] of [
    ['mode', 'agent'],
    ['status', 'archived'],
  ])
    await expect(filterOption(group, value)).toHaveAttribute('aria-checked', 'true')
  await filterMenu.getByRole('menuitem', { name: 'Reset filters', exact: true }).click()
  for (const [group, value] of [
    ['mode', 'all'],
    ['status', 'active'],
    ['folder', '__all__'],
  ])
    await expect(filterOption(group, value)).toHaveAttribute('aria-checked', 'true')
  await expect(history.locator('.nawa-history-open')).not.toHaveCount(0)
  const defaultHistoryCount = await history.locator('.nawa-history-open').count()
  await filterMenu.getByRole('menuitem', { name: 'Reset filters', exact: true }).click()
  for (const [group, value] of [
    ['mode', 'all'],
    ['status', 'active'],
    ['folder', '__all__'],
  ])
    await filterOption(group, value).click()
  await expect(history.locator('.nawa-history-open')).toHaveCount(defaultHistoryCount)
  await page.keyboard.press('Escape')
  await expect(filterMenu).toBeHidden()
  await expect(history).toBeVisible()
  await expect(filterTrigger).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(history).toBeHidden()
  report(
    'History has one categorized filter menu; independent choices reset together and Escape closes one layer',
  )

  await main.locator('.nawa-workspace-panel:not([hidden]) .nawa-chat-mode').selectOption('agent')
  const agentComposer = main.locator('.nawa-workspace-panel:not([hidden]) textarea')
  await expect(agentComposer).toBeVisible()
  await agentComposer.fill('Keep this Agent draft when returning to Workspace')
  const agentTextarea = await agentComposer.elementHandle()
  await main
    .locator('.nawa-workspace-panel:not([hidden]) .nawa-chat-mode')
    .selectOption('workspace')
  await expectDraft()
  await main.locator('.nawa-workspace-panel:not([hidden]) .nawa-chat-mode').selectOption('agent')
  await expect(agentComposer).toHaveValue('Keep this Agent draft when returning to Workspace')
  assert.equal(await agentTextarea.evaluate((node) => node.isConnected), true)
  await page.getByTestId('shell-show-chat').click()
  await expect(main.locator('.nawa-workspace-panel:not([hidden]) .nawa-chat-mode')).toHaveValue(
    'agent',
  )
  await expect(agentComposer).toHaveValue('Keep this Agent draft when returning to Workspace')
  await screenshot('desktop-agent-chat')
  await main
    .locator('.nawa-workspace-panel:not([hidden]) .nawa-chat-mode')
    .selectOption('workspace')
  await expectDraft()
  report('Composer mode changes preserve both drafts; returning to Chat retains the current mode')

  await openSection('files')
  await openSettings()
  let settings = settingsPage.getByRole('region', { name: 'Settings', exact: true })
  await selectSettings('knowledge')
  await settings
    .getByRole('button', { name: 'Configure models in AI & Models', exact: true })
    .click()
  const address = settings.getByRole('textbox', { name: 'Server address', exact: true })
  await address.fill('http://127.0.0.1:8099/v1')
  const originalSettingsPage = settingsPage
  await openSettings()
  assert.equal(settingsPage, originalSettingsPage, 'Repeated Settings opens reuse the same window')
  await expect(address).toHaveValue('http://127.0.0.1:8099/v1')
  await expectSection('files')
  await expectDraft()
  await selectSettings('general')
  await selectSettings('aiModel')
  await expect(address).toHaveValue('http://127.0.0.1:8099/v1')
  await requestSettingsClose()
  await expect(settings.getByText('Discard unsaved settings?', { exact: true })).toBeVisible()
  await settings.getByRole('button', { name: 'Keep editing', exact: true }).click()
  await expect(address).toHaveValue('http://127.0.0.1:8099/v1')
  await settingsPage.screenshot({ path: path.join(output, 'desktop-settings-draft.png') })
  await requestSettingsClose()
  await settings.getByRole('button', { name: 'Discard and close', exact: true }).click()
  await expect.poll(() => settingsPage.isClosed()).toBe(true)
  await expectDraft()
  report(
    'Settings reuses one window, retains drafts across tabs and repeated opens, and guards explicit close',
  )

  const savedModel = await openSavedModel()
  settings = settingsPage.getByRole('region', { name: 'Settings', exact: true })
  assert.deepEqual(
    await settingsPage.evaluate(() => [
      window.sidebarFixture.state.workspaceModelTests,
      window.sidebarFixture.state.generalAgentModelTests,
    ]),
    [0, 0],
    'Expanding a model card must not start a provider test',
  )
  await settingsPage.evaluate(() => {
    window.sidebarFixture.state.holdWorkspaceModelTest = true
    window.sidebarFixture.state.holdGeneralAgentModelTest = true
  })
  await savedModel.getByRole('button', { name: 'Test model', exact: true }).click()
  await expect(
    savedModel.getByRole('button', { name: 'Testing Workspace…', exact: true }),
  ).toBeDisabled()
  // While a model test runs, close attempts are blocked: Escape funnels into
  // the same busy guard as the native window close. Wait for the modal's
  // busy summary so the guard is committed before pressing Escape.
  await expect(settingsPage.locator('.set-activity-summary')).toContainText('in progress')
  await settingsPage.keyboard.press('Escape')
  await expect(settings).toBeVisible()
  await settingsPage.evaluate(() => window.sidebarFixture.resolveWorkspaceModelTest())
  await expect(
    savedModel.getByRole('button', { name: 'Testing General Agent…', exact: true }),
  ).toBeDisabled()
  await expect(settingsPage.locator('.set-activity-summary')).toContainText('in progress')
  await settingsPage.keyboard.press('Escape')
  await expect(settings).toBeVisible()
  await expect(settings.getByText('Discard unsaved settings?', { exact: true })).toHaveCount(0)
  await selectSettings('general')
  await selectSettings('aiModel')
  await openSettings()
  await expect(savedModel.getByRole('button', { name: 'Stop test', exact: true })).toBeEnabled()
  await savedModel.getByRole('button', { name: 'Stop test', exact: true }).click()
  await expect(savedModel.getByRole('button', { name: 'Test model', exact: true })).toBeEnabled()
  await expect(savedModel.locator('.nawa-model-readiness')).toContainText('The test was stopped.')
  assert.equal(
    await settingsPage.evaluate(() => window.sidebarFixture.state.cancelledGeneralAgentModelTests),
    1,
  )
  await settingsPage.evaluate(() => {
    window.sidebarFixture.state.holdWorkspaceModelTest = false
    window.sidebarFixture.state.holdGeneralAgentModelTest = false
  })
  await savedModel.getByRole('button', { name: 'Test model', exact: true }).click()
  await expect(savedModel.locator('.nawa-model-readiness')).toContainText(
    'General Agent: tool round trip passed.',
  )
  await settingsPage.screenshot({ path: path.join(output, 'desktop-model-readiness.png') })
  await requestSettingsClose()
  await settings.getByRole('button', { name: 'Discard and close', exact: true }).click()
  await expect.poll(() => settingsPage.isClosed()).toBe(true)
  await closeSection('files')
  await expectDraft()
  report('Model tests guard window close, survive tab changes, and cancel before closing')

  await destination('files').focus()
  await page.keyboard.press('ArrowDown')
  await expect(rail.locator(':focus')).toHaveCount(1)
  await expect(destination('files')).not.toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(destination('files')).toBeFocused()
  await page.keyboard.press('Home')
  await expect(page.getByTestId('shell-show-chat')).toBeFocused()
  report('Icon rail supports predictable keyboard focus without activating another section')
  await measure('desktop-complete')

  await page.evaluate(() => window.sidebarFixture.openEditor())
  await expect(main.locator('.ex-editor-placeholder')).toBeVisible()
  await expectNativeLayout(false)
  await openSection('files')
  await page.evaluate(() => window.sidebarFixture.openEditor('second'))
  await expect(page.locator('.tab-document .tab-title')).toHaveText(['notes.txt', 'handbook.md'])
  const firstTab = page.getByRole('tab', { name: 'notes.txt', exact: true })
  const secondTab = page.getByRole('tab', { name: 'handbook.md', exact: true })
  await firstTab.click()
  await screenshot('desktop-multiple-tabs')
  await firstTab.locator('.tab-close').click()
  await expect(secondTab).toHaveAttribute('aria-selected', 'true')
  await page.evaluate(() => window.sidebarFixture.activateHome())
  await expect(secondTab).toHaveAttribute('aria-selected', 'false')
  await secondTab.click()
  await secondTab.locator('.tab-close').click()
  await expect(secondTab).toHaveCount(0)
  assert.ok(Math.abs((await page.locator('.tab-bar').boundingBox()).x) <= 1)
  await page.evaluate(() => window.sidebarFixture.openEditor())
  await closeSection('files')
  const editorActivations = await page.evaluate(
    () => window.sidebarFixture.state.tabActivations.length,
  )
  for (const name of sections) {
    await openSection(name)
    await expect(main.locator('.ex-editor-placeholder')).toBeVisible()
    await expectNativeLayout(false)
    const sectionBox = await panel.boundingBox()
    const mainBox = await main.boundingBox()
    assert.ok(
      sectionBox.x + sectionBox.width <= mainBox.x + 1,
      'Desktop section panels must reserve their space outside the native editor bounds',
    )
    await closeSection(name)
    await expectNativeLayout(false)
  }
  const editorBeforeHistory = await main.boundingBox()
  await openHistory()
  await expectNativeLayout(true)
  assert.deepEqual(await main.boundingBox(), editorBeforeHistory)
  await closeHistory()
  await expectNativeLayout(false)
  assert.equal(
    await page.evaluate(() => window.sidebarFixture.state.tabActivations.length),
    editorActivations,
    'Section navigation must not activate Home over the current editor',
  )
  await openSection('files')
  await note.getByRole('checkbox').check()
  await note.focus()
  await page.keyboard.press('F2')
  const rename = page.getByRole('dialog', { name: 'Rename item', exact: true })
  await expect(rename).toBeVisible()
  await expect(rename.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('notes.txt')
  await expectNativeLayout(true)
  await rename.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(rename).toHaveCount(0)
  await expectNativeLayout(false)
  await note.focus()
  await page.keyboard.press('Control+c')
  await expect(
    panel.getByText('Files copied to Nawa clipboard. Open a destination folder and choose Paste.', {
      exact: true,
    }),
  ).toBeVisible()
  const rootRequests = await page.evaluate(() => window.sidebarFixture.state.workspaceRootRequests)
  await page.keyboard.press('F5')
  await expect
    .poll(() => page.evaluate(() => window.sidebarFixture.state.workspaceRootRequests))
    .toBeGreaterThan(rootRequests)
  await expect(main.locator('.ex-editor-placeholder')).toBeVisible()
  await note.getByRole('checkbox').check()
  await page.evaluate(() => {
    window.sidebarFixture.state.failIndex = true
  })
  await panel.getByRole('button', { name: 'Index selected files', exact: true }).click()
  await panel.getByRole('button', { name: 'Indexing details', exact: true }).click()
  const indexingDetails = page.getByRole('dialog', { name: 'Indexing details', exact: true })
  await expect(indexingDetails).toBeVisible()
  await expect(indexingDetails.getByRole('alert')).toContainText(
    'Embedding service unavailable in fixture',
  )
  await expectNativeLayout(true)
  await indexingDetails.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(indexingDetails).toBeHidden()
  await expectNativeLayout(false)
  await page.evaluate(() => {
    window.sidebarFixture.state.failIndex = false
  })
  await closeSection('files')
  report('File rename, copy, and refresh shortcuts remain usable beside an open editor')
  report(
    'Indexing details remain usable with a hidden chat and suspend only the native editor overlay',
  )
  await measure('desktop-editor')
  await page.setViewportSize({ width: 800, height: 760 })
  const compactEditorBounds = await main.boundingBox()
  await openSettings()
  await expectNativeLayout(false)
  assert.deepEqual(await main.boundingBox(), compactEditorBounds)
  await closeSettings()
  await expectNativeLayout(false)
  await page.evaluate(() => window.sidebarFixture.activateHome())
  await expectDraft()
  await page.setViewportSize({ width: 1440, height: 900 })
  report(
    'Native layout bridge reserves desktop panels, suspends compact overlays, and returns to the same chat draft',
  )

  for (const language of ['en', 'ja', 'ar']) {
    for (const width of [800, 390]) {
      await page.setViewportSize({ width, height: 760 })
      await page.goto(
        base +
          `?workspace&unified-shell&lang=${language}&theme=${language === 'ar' ? 'dark' : 'light'}`,
      )
      await expect(rail).toBeVisible()
      await expectWindowBrand()
      const localComposer = main.getByRole('textbox', {
        name:
          language === 'ar'
            ? 'رسالة إلى ناوا'
            : language === 'ja'
              ? 'Nawa にメッセージ'
              : 'Message Nawa',
        exact: true,
      })
      await localComposer.fill(`Retain ${language} draft at ${width}px`)
      for (const name of sections) {
        await openSection(name)
        await expectFits('#shell-section-panel')
        await expectFits('.nawa-shell-rail')
        await expectFits('[data-testid="nawa-explorer"]')
        assert.ok(
          Math.abs(
            (await panel.boundingBox()).y - (await page.locator('.tab-bar').boundingBox()).height,
          ) <= 1,
          'Compact sidebar overlay stays below the tab strip',
        )
        if (name === 'files') {
          await expectFilesHeader()
          await expect(panel.locator('.ex-file-list')).toHaveCount(0)
          for (const remove of await panel.getByTestId('shell-root-remove').all()) {
            const row = await remove.locator('..').boundingBox()
            const button = await remove.boundingBox()
            assert.ok(
              language === 'ar'
                ? button.x <= row.x + 12
                : button.x + button.width >= row.x + row.width - 12,
              'Remove stays at the trailing edge of its own workspace root',
            )
          }
        }
        const railBox = await rail.boundingBox()
        const panelBox = await panel.boundingBox()
        assert.ok(
          Math.abs(
            language === 'ar'
              ? panelBox.x + panelBox.width - railBox.x
              : panelBox.x - railBox.x - railBox.width,
          ) <= 1,
          'Compact section must touch its rail without counting the rail width twice',
        )
        assert.equal(
          await destination(name).evaluate((button) => {
            const rect = button.getBoundingClientRect()
            const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
            return hit === button || button.contains(hit)
          }),
          true,
          'The active icon must remain reachable to close its panel',
        )
        await measure(`${language}-${width}-${name}`)
        await screenshot(`${language}-${width}-${name}`)
        await closeSection(name)
        await expect(localComposer).toHaveValue(`Retain ${language} draft at ${width}px`)
        await expectFits('.nawa-shell-main .ai-input-box')
      }
      const modelCard = await openSavedModel(language)
      await settingsPage.setViewportSize({ width, height: 760 })
      await expect
        .poll(() => modelCard.evaluate((node) => node.scrollWidth <= node.clientWidth + 1))
        .toBe(true)
      await expect
        .poll(() =>
          settingsPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        )
        .toBe(true)
      assert.equal(
        await settingsPage.evaluate(() => window.sidebarFixture.state.generalAgentModelTests),
        0,
      )
      await modelCard.locator('.nawa-model-readiness').scrollIntoViewIfNeeded()
      await settingsPage.screenshot({
        path: path.join(output, `${language}-${width}-model-readiness.png`),
      })
      await closeSettings()
      await expect(localComposer).toHaveValue(`Retain ${language} draft at ${width}px`)
      const compactBeforeHistory = await main.boundingBox()
      await openHistory()
      await expectFits('.nawa-history-panel')
      assert.deepEqual(await main.boundingBox(), compactBeforeHistory)
      await page.evaluate(() => window.sidebarFixture.setAgentHistoryStatus('save-failed'))
      await expect(history.locator('[data-conversation-id="fixture-agent-result"]')).toContainText(
        language === 'ar'
          ? 'يتطلب الحفظ الانتباه'
          : language === 'ja'
            ? '保存の確認が必要です'
            : 'Save needs attention',
      )
      await page.evaluate(() => window.sidebarFixture.setAgentHistoryStatus(undefined))
      await screenshot(`${language}-${width}-history`)
      await closeHistory()
      await expect(localComposer).toHaveValue(`Retain ${language} draft at ${width}px`)
      const railBounds = await rail.boundingBox()
      if (language === 'ar') assert.ok(railBounds.x + railBounds.width >= width - 1)
      else assert.ok(railBounds.x <= 1)
      await page.evaluate(() => window.sidebarFixture.openEditor())
      await expectNativeLayout(false)
      await openSection('files')
      await expectNativeLayout(true)
      await closeSection('files')
      await expectNativeLayout(false)
      await page.evaluate(() => window.sidebarFixture.activateHome())
      await expect(localComposer).toHaveValue(`Retain ${language} draft at ${width}px`)
      report(
        `${language} ${width}px: panels fit, rail remains reachable, and closing restores the draft`,
      )
    }
  }

  await page.setViewportSize({ width: 1280, height: 760 })
  await openSection('files')
  await screenshot('ar-desktop-tabs')
  await closeSection('files')
  await page.setViewportSize({ width: 900, height: 760 })
  await page.evaluate(() => {
    localStorage.setItem('nawa.shell.panel-width.v1', '560')
    localStorage.setItem('nawa.shell.panel.v1', 'files')
  })
  await page.goto(base + '?workspace&unified-shell')
  await expectSection('files')
  const splitter = page.locator('.nawa-section-splitter')
  await expect(splitter).toBeVisible()
  const currentWidth = Number(await splitter.getAttribute('aria-valuenow'))
  const maximumWidth = Number(await splitter.getAttribute('aria-valuemax'))
  assert.ok(
    currentWidth <= maximumWidth,
    'Restored section width must respect the current window maximum',
  )
  assert.ok((await panel.boundingBox()).width <= maximumWidth + 1)
  assert.ok(
    (await main.boundingBox()).width >= 320,
    'Restoring a wide section must leave usable chat space',
  )
  await measure('stored-wide-panel-at-900')
  await screenshot('stored-wide-panel-at-900')
  report('A saved 560px section clamps to the available space at the 900px desktop threshold')

  assert.deepEqual(errors, [], 'The renderer must not report uncaught errors')
  await fs.writeFile(path.join(output, 'metrics.json'), JSON.stringify(measurements, null, 2))
  report('No uncaught renderer errors')
  console.log('Screenshots and layout measurements: ' + output)
  console.log(
    'Native bridge geometry is recorded; actual Electron WebContentsView visibility needs the Electron e2e suite.',
  )
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await browser?.close()
  await server.close()
}
