import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { DEFAULT_RAG_SETTINGS } from '../apps/shell/src/shared/rag-api'
import { DEFAULT_ANALYTICS_SETTINGS } from '../apps/shell/src/shared/analytics-api'
import { closeAndSaveVideo, launchShell, screenshotPath } from './helpers'

test('file context actions prepare exact tables, index only selected files and reuse unchanged content', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nawa-file-chat-menu-'))
  const documents = join(scratch, 'Documents'),
    userDataDir = join(scratch, 'state')
  await mkdir(documents)
  await mkdir(userDataDir)
  const sales = join(documents, 'sales.csv'),
    unselected = join(documents, 'unselected.csv')
  const original = 'id,amount\nA,0.10\nB,0.20\n'
  await writeFile(sales, original)
  await writeFile(unselected, 'id,amount\nX,99.00\n')
  await writeFile(
    join(userDataDir, 'workspace-folders.json'),
    JSON.stringify({ version: 1, roots: [documents] }),
  )
  await mkdir(join(userDataDir, 'analytics'))
  await writeFile(
    join(userDataDir, 'analytics', 'settings-v1.json'),
    JSON.stringify({
      ...DEFAULT_ANALYTICS_SETTINGS,
      allowAgentPreparation: true,
      allowAgentApproval: true,
    }),
  )
  let embeddings = 0
  let rejectEmbeddings = false
  const endpoints: string[] = []
  const server = createServer(async (request, response) => {
    endpoints.push(request.url ?? '')
    response.setHeader('Content-Type', 'application/json')
    if (request.url !== '/v1/embeddings') {
      response.writeHead(404)
      response.end('{}')
      return
    }
    if (rejectEmbeddings) {
      response.writeHead(404)
      response.end('{"error":"Embedding model unavailable"}')
      return
    }
    let body = ''
    for await (const chunk of request) body += chunk
    const { input } = JSON.parse(body) as { input: string[] }
    embeddings++
    response.end(
      JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [0.6, 0.8] })) }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  const launched = await launchShell({
    userDataDir,
    onboardingSeen: true,
    videoDir: 'file-chat-menu',
  })
  const { page } = launched
  try {
    await page.getByTestId('shell-destination-files').click()
    await page.getByRole('treeitem', { name: basename(documents), exact: true }).click()
    const row = page.getByRole('treeitem', { name: 'sales.csv', exact: true })
    await expect(row).toBeVisible()
    await expect(page.locator('.ex-command-bar')).toHaveCount(0)
    await expect(page.locator('.ex-new-button')).toHaveCount(0)
    const fileOptions = page
      .locator('.nawa-files-header-actions')
      .getByRole('button', { name: 'More actions', exact: true })
    const sortOptions = page
      .locator('.nawa-files-header-actions')
      .getByRole('button', { name: 'Sort', exact: true })
    await sortOptions.click()
    await page.getByRole('menuitemcheckbox', { name: 'Sort: Size', exact: true }).click()
    await expect(page.locator('.ex-tree-file').first()).toContainText('unselected.csv')
    await sortOptions.click()
    await page.getByRole('menuitemcheckbox', { name: 'Descending', exact: true }).click()
    await expect(page.locator('.ex-tree-file').first()).toContainText('sales.csv')
    // Folder contents stay in the same tree when sorting; no duplicate list is mounted.
    await expect(page.locator('.ex-file-list')).toHaveCount(0)
    await sortOptions.click()
    await page.getByRole('menuitemcheckbox', { name: 'Sort: Name', exact: true }).click()
    await sortOptions.click()
    await page.getByRole('menuitemcheckbox', { name: 'Ascending', exact: true }).click()
    await expect(page.locator('.ex-tree-file').first()).toContainText('sales.csv')
    await fileOptions.click()
    await page.getByRole('menuitemcheckbox', { name: 'Compact spacing', exact: true }).click()
    await expect(page.getByTestId('nawa-explorer')).toHaveClass(/ex-compact/)
    await fileOptions.click()
    await page.getByRole('menuitemcheckbox', { name: 'Compact spacing', exact: true }).click()
    const panel = page.locator('.nawa-workspace-control-panel')
    const workspace = panel.locator('.nawa-workspace-panel[aria-label="Workspace chat"]')
    const composer = workspace.locator('.ai-input-box')
    const history = page.getByTestId('shell-destination-history')
    await expect(history).toBeEnabled()
    const model = workspace
      .locator('.nawa-composer-model')
      .getByRole('combobox', { name: 'Chat model', exact: true })
    await expect(model).toBeVisible()
    const longModelName = 'Local analysis profile with a deliberately long name for the composer'
    await page.evaluate(async (name) => {
      const settings = await window.aiOffice.getAiSettings()
      await window.aiOffice.setAiSettings({
        ...settings,
        chatModels: [
          {
            id: 'composer-model',
            name,
            provider: 'custom',
            config: {
              model: 'local-analysis-model-with-a-long-server-name',
              apiKey: '',
              baseUrl: 'http://127.0.0.1:1/v1',
            },
          },
        ],
      })
      window.dispatchEvent(new Event('nawa:models-changed'))
    }, longModelName)
    await model.selectOption('composer-model')
    await expect(model).toHaveAttribute(
      'title',
      `${longModelName} · local-analysis-model-with-a-long-server-name (custom)`,
    )
    await expect(history).toHaveAccessibleName(/history/i)
    await expect(history).toHaveAttribute('aria-haspopup', 'dialog')
    await expect(model).toHaveCSS('text-overflow', 'ellipsis')
    await expect(panel.locator('.ws-chat-head')).toHaveCount(0)
    const header = panel.locator('.nawa-workspace-chat-header')
    const newChat = header.getByRole('button', { name: 'New chat', exact: true })
    const index = page
      .locator('.nawa-files-header-actions')
      .getByRole('button', { name: 'Index selected files', exact: true })
    await expect(newChat).toBeVisible()
    await expect(index).toBeVisible()
    const draft = composer.getByRole('textbox', { name: 'Message Nawa' })
    expect((await history.boundingBox())!.y).toBeLessThan((await draft.boundingBox())!.y)
    // The model sits above the composer, within the same horizontal bounds.
    const modelBounds = (await model.boundingBox())!,
      inputBounds = (await composer.boundingBox())!
    expect(modelBounds.x).toBeGreaterThanOrEqual(inputBounds.x - 1)
    expect(modelBounds.x + modelBounds.width).toBeLessThanOrEqual(
      inputBounds.x + inputBounds.width + 1,
    )
    expect(modelBounds.y + modelBounds.height).toBeLessThanOrEqual(inputBounds.y + 1)
    await draft.fill('Draft retained while toggling Files and switching chats')
    const filesToggle = page.getByTestId('shell-destination-files')
    await filesToggle.click()
    await expect(page.locator('.nawa-files-panel')).toBeHidden()
    await expect(panel).toBeVisible()
    await expect(draft).toHaveValue('Draft retained while toggling Files and switching chats')
    await filesToggle.click()
    await expect(page.locator('.nawa-files-tree-view')).toBeVisible()
    await expect(row).toBeVisible()
    const mode = panel.locator('.nawa-workspace-panel:not([hidden]) .nawa-chat-mode')
    await mode.selectOption('agent')
    await expect(panel.locator('.pi-chat')).toBeVisible()
    await page.getByTestId('shell-show-chat').click()
    await expect(mode).toHaveValue('agent')
    await mode.selectOption('workspace')
    await expect(draft).toHaveValue('Draft retained while toggling Files and switching chats')
    await filesToggle.click()
    await expect(row).toBeVisible()
    const tabBar = (await page.locator('.tab-bar').boundingBox())!
    expect((await panel.boundingBox())!.y).toBeGreaterThanOrEqual(tabBar.y + tabBar.height)
    await expect(history).toBeVisible()
    await page.screenshot({
      path: screenshotPath('workspace-chat-with-files-tree'),
      fullPage: true,
    })
    await history.click()
    const conversations = page.getByRole('dialog', { name: 'Conversation history' })
    const activeConversation = conversations.locator(
      'button[data-conversation-id][aria-current="true"]',
    )
    await expect(activeConversation).toBeVisible()
    const conversation = await activeConversation.getAttribute('data-conversation-id')
    await conversations.getByRole('button', { name: 'Close history' }).click()
    await newChat.click()
    await expect(draft).toHaveValue('')
    await history.click()
    await expect(activeConversation).toBeVisible()
    await expect(activeConversation).not.toHaveAttribute('data-conversation-id', conversation!)
    await conversations.locator(`button[data-conversation-id="${conversation}"]`).click()
    await expect(draft).toHaveValue('Draft retained while toggling Files and switching chats')
    await draft.fill('')
    await page.screenshot({
      path: screenshotPath('directory-chat-docked-composer'),
      fullPage: true,
    })
    await page.evaluate(async (path) => window.nawaAnalytics.statuses([path], true), sales)
    await row.getByRole('checkbox').check()
    await row.click({ button: 'right' })
    const menu = page.getByRole('menu', { name: 'Explorer actions' })
    await expect(
      menu.getByRole('menuitem', { name: 'Chat with this file', exact: true }),
    ).toBeEnabled()
    await menu.getByRole('menuitem', { name: 'Index for file chat', exact: true }).click()
    const setupFailure = page.getByRole('dialog', { name: 'Indexing details', exact: true })
    const detailsButton = page.getByRole('button', { name: 'Indexing details', exact: true })
    await expect(detailsButton).toBeVisible()
    await expect(setupFailure).not.toBeVisible()
    await detailsButton.click()
    await expect(setupFailure).toContainText('Choose an embedding model')
    await setupFailure.getByRole('button', { name: 'Close', exact: true }).click()
    const searchIcon = row.locator('.nawa-file-status[aria-label^="Search:"]')
    const searchTooltip = page.getByRole('tooltip').filter({ hasText: /^Search:/ })
    const analysisTooltip = page.getByRole('tooltip').filter({ hasText: /^Analysis:/ })
    await expect(searchIcon).toHaveAttribute('data-state', 'failed')
    await searchIcon.hover()
    await expect(searchTooltip).toContainText('Choose an embedding model')
    await expect(searchTooltip).toContainText('Knowledge')
    await page.screenshot({
      path: screenshotPath('file-chat-setup-failure-tooltip'),
      fullPage: true,
    })
    await row.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Prepare tables for analysis', exact: true }).click()
    await expect(row.locator('.nawa-file-status[aria-label^="Analysis:"]')).toHaveAttribute(
      'data-state',
      'ready',
    )
    await expect(setupFailure).not.toBeVisible()
    expect(embeddings).toBe(0)
    await expect(
      page
        .locator('.ex-tree-file')
        .filter({ hasText: 'unselected.csv' })
        .locator('.nawa-file-status[aria-label^="Analysis:"]'),
    ).toHaveAttribute('data-state', 'waiting')

    await page.evaluate(
      async (settings) => {
        await window.nawaRag.save(settings)
      },
      {
        ...DEFAULT_RAG_SETTINGS,
        enabled: true,
        model: 'test-embeddings',
        dimensions: 2,
        tokenizer: 'conservative',
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
      },
    )
    rejectEmbeddings = true
    await row.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Index for file chat', exact: true }).click()
    await expect(searchIcon).toHaveAttribute('data-state', 'failed')
    await searchIcon.hover()
    await expect(searchTooltip).toContainText('Embedding server HTTP 404')
    await expect(searchTooltip).toContainText('Load an embedding model')
    await expect(setupFailure).not.toBeVisible()
    await page.screenshot({
      path: screenshotPath('file-chat-model-failure-tooltip'),
      fullPage: true,
    })
    rejectEmbeddings = false
    await row.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Index for file chat', exact: true }).click()
    await expect(row.locator('.nawa-file-status[aria-label^="Search:"]')).toHaveAttribute(
      'data-state',
      'ready',
    )
    await searchIcon.hover()
    await expect(searchTooltip).toContainText('Indexed for search')
    await expect(searchTooltip).not.toContainText('HTTP 404')
    expect(embeddings).toBeGreaterThan(0)
    const beforeRefresh = embeddings
    await row.click({ button: 'right' })
    await expect(
      menu.getByRole('menuitem', { name: 'Reindex / refresh for file chat', exact: true }),
    ).toBeEnabled()
    await page.screenshot({ path: screenshotPath('file-chat-menu'), fullPage: true })
    await menu
      .getByRole('menuitem', { name: 'Reindex / refresh for file chat', exact: true })
      .click()
    await expect(
      page.getByRole('button', { name: 'Index selected files', exact: true }),
    ).toBeEnabled()
    await expect(setupFailure).not.toBeVisible()
    expect(embeddings).toBe(beforeRefresh)

    await row.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Indexing & analysis details', exact: true }).click()
    const details = page.getByRole('dialog', { name: 'Indexing & analysis details' })
    await expect(details).toContainText('Ready for analysis')
    await expect(details).toContainText('2 included rows')
    await expect(details).toContainText('Indexed for search')
    await expect(details).not.toContainText('unselected.csv')
    await page.screenshot({ path: screenshotPath('file-chat-details'), fullPage: true })
    await details.getByRole('button', { name: 'Close', exact: true }).click()
    const catalog = await page.evaluate(
      async (folder) => window.nawaAnalytics.catalog(folder),
      documents,
    )
    expect(catalog.datasets.map((dataset) => dataset.path)).toEqual([sales])
    expect(await readFile(sales, 'utf8')).toBe(original)
    // Pause automatic work so this change must be handled by the context-menu refresh.
    await page.evaluate(async () => {
      await Promise.all([window.nawaRag.cancel(), window.nawaAnalytics.cancel()])
    })
    const updated = 'id,amount\nA,4.00\nB,5.00\nC,6.00\n'
    await writeFile(sales, updated)
    await expect(row.locator('.nawa-file-status[aria-label^="Search:"]')).toHaveAttribute(
      'data-state',
      'attention',
    )
    await expect(row.locator('.nawa-file-status[aria-label^="Analysis:"]')).toHaveAttribute(
      'data-state',
      'attention',
    )
    await searchIcon.hover()
    await expect(searchTooltip).toContainText('content changed')
    await expect(searchTooltip).toContainText('Reindex / refresh for file chat')
    await row.locator('.nawa-file-status[aria-label^="Analysis:"]').hover()
    await expect(analysisTooltip).toContainText('Prepare tables for analysis')
    await row.click({ button: 'right' })
    await menu
      .getByRole('menuitem', { name: 'Reindex / refresh for file chat', exact: true })
      .click()
    await expect(row.locator('.nawa-file-status[aria-label^="Search:"]')).toHaveAttribute(
      'data-state',
      'ready',
    )
    await expect(row.locator('.nawa-file-status[aria-label^="Analysis:"]')).toHaveAttribute(
      'data-state',
      'ready',
    )
    await expect(setupFailure).not.toBeVisible()
    const refreshed = await page.evaluate(
      async (folder) => window.nawaAnalytics.catalog(folder),
      documents,
    )
    expect(refreshed.datasets[0].rows).toBe(3)
    expect(refreshed.datasets[0].generation).not.toBe(catalog.datasets[0].generation)
    expect(embeddings).toBeGreaterThan(beforeRefresh)
    expect(await readFile(sales, 'utf8')).toBe(updated)
    expect(endpoints.every((endpoint) => endpoint === '/v1/embeddings')).toBe(true)
  } finally {
    await closeAndSaveVideo(launched, 'file-chat-menu')
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  }
})
