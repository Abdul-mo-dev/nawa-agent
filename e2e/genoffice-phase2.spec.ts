import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { launchShell, closeAndSaveVideo, screenshotPath, waitForPageWithUrl } from './helpers'

async function notePage(app: ElectronApplication, file: string): Promise<Page> {
  let found: Page | undefined
  await expect(async () => {
    for (const page of app.context().pages()) {
      if (
        page.url().includes('://markdown/') &&
        (await page
          .locator('.status-file')
          .textContent()
          .catch(() => '')) === file
      )
        found = page
    }
    expect(found).toBeTruthy()
  }).toPass({ timeout: 30_000 })
  return found!
}

test('linked notes navigate to headings and blocks, retain their root, and expose backlinks, tags and graph', async () => {
  test.setTimeout(150_000)
  const root = await mkdtemp(join(tmpdir(), 'nawa-wiki-e2e-'))
  await mkdir(join(root, 'sub'))
  const source = join(root, 'Index.md')
  const original =
    '# Index\n\n[[sub/Target#Details|Go to details]]\n\n[[sub/Target#^block-one|Go to block]]\n\n![[sub/pic.png|80]]\n\n#work\n'
  await writeFile(source, original)
  await writeFile(
    join(root, 'sub', 'Target.md'),
    '# Target\n\n## Details\n\nDestination text ^block-one\n\n#work\n',
  )
  await writeFile(join(root, 'Other.md'), '# Other\n\n[[sub/Target]]\n')
  await writeFile(
    join(root, 'sub', 'pic.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    ),
  )
  // The selected file is deliberately outside the global default notes folder.
  const unrelated = await mkdtemp(join(tmpdir(), 'nawa-wiki-unrelated-'))
  const launched = await launchShell({
    onboardingSeen: true,
    videoDir: 'genoffice-wiki',
    openFile: source,
    settings: { defaultSaveDir: unrelated },
  })
  try {
    const shell = await waitForPageWithUrl(launched.app, '/shell/out/renderer/')
    const index = await waitForPageWithUrl(launched.app, '://markdown/')
    await expect(index.locator('.doc-editor h1')).toHaveText('Index')
    await expect(index.locator('.wiki-embed-img')).toBeVisible()
    await expect
      .poll(() =>
        index.locator('.wiki-embed-img').evaluate((img: HTMLImageElement) => img.naturalWidth),
      )
      .toBe(1)
    await index
      .locator('[data-wiki-target="[[sub/Target#Details|Go to details]]"]:not(.wiki-alias-hidden)')
      .click({ modifiers: ['ControlOrMeta'] })
    const target = await notePage(launched.app, 'Target.md')
    await expect(target.locator('.doc-editor h1')).toHaveText('Target')
    await expect
      .poll(() =>
        target.evaluate(
          () => window.getSelection()?.anchorNode?.parentElement?.closest('h2')?.textContent,
        ),
      )
      .toBe('Details')
    await target.getByRole('button', { name: 'Backlinks', exact: true }).click()
    const backlinks = target.getByRole('complementary', { name: 'Backlinks' })
    await expect(
      backlinks.getByRole('button', { name: 'Index sub/Target#Details', exact: true }),
    ).toBeVisible()
    await expect(backlinks.getByRole('button', { name: /Other/ })).toBeVisible()
    await backlinks.getByRole('button', { name: 'Index sub/Target#Details', exact: true }).click()
    await expect(shell.locator('.tab-item.active')).toContainText('Index')
    await index
      .locator('[data-wiki-target="[[sub/Target#^block-one|Go to block]]"]:not(.wiki-alias-hidden)')
      .click({ modifiers: ['ControlOrMeta'] })
    await expect
      .poll(() =>
        target.evaluate(
          () => window.getSelection()?.anchorNode?.parentElement?.closest('p')?.textContent,
        ),
      )
      .toContain('Destination text')
    await target.screenshot({ path: screenshotPath('genoffice-wiki-backlinks') })
    await target.getByRole('button', { name: 'Tags', exact: true }).click()
    await expect(backlinks).not.toBeVisible()
    expect((await target.locator('.doc-editor').boundingBox())!.width).toBeGreaterThan(180)
    const tags = target.getByRole('complementary', { name: 'Tags' })
    await tags.getByRole('button', { name: /#work/ }).click()
    await expect(tags.getByRole('button', { name: 'Index', exact: true })).toBeVisible()
    await target.getByRole('button', { name: 'Graph view', exact: true }).click()
    const graph = target.getByRole('dialog', { name: 'Graph view' })
    await expect(graph.locator('canvas')).toBeVisible()
    await expect(graph.locator('.graph-note-links button')).toHaveCount(3)
    await graph.getByRole('textbox', { name: 'Notes in graph', exact: true }).fill('Other')
    await expect(graph.locator('.graph-note-links button')).toHaveCount(1)
    await target.screenshot({ path: screenshotPath('genoffice-wiki-graph') })
    await target.keyboard.press('Escape')
    await expect(graph).not.toBeVisible()
    await target.getByRole('button', { name: 'Graph view', exact: true }).click()
    await graph.getByRole('button', { name: 'Close the graph', exact: true }).click()
    await expect(graph).not.toBeVisible()
    await target.screenshot({ path: screenshotPath('genoffice-wiki-tags') })
    await target.getByRole('button', { name: 'Graph view', exact: true }).click()
    await graph.locator('.graph-note-links button', { hasText: 'Other' }).click()
    await expect((await notePage(launched.app, 'Other.md')).locator('.doc-editor h1')).toHaveText(
      'Other',
    )
    expect(await readFile(source, 'utf8')).toBe(original)
    const movedRoot = await mkdtemp(join(tmpdir(), 'nawa-wiki-saveas-'))
    const moved = join(movedRoot, 'Relocated.md')
    await writeFile(join(movedRoot, 'Companion.md'), '# Companion\n')
    await launched.app.evaluate(({ dialog }, targetPath) => {
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: targetPath,
      })) as typeof dialog.showSaveDialog
    }, moved)
    await shell.locator('.tab-item', { hasText: 'Target' }).click()
    await expect(shell.locator('.tab-item.active')).toContainText('Target')
    await target.getByRole('button', { name: /Save As/ }).click()
    await expect(target.locator('.status-file')).toHaveText('Relocated.md')
    await target.getByRole('button', { name: 'Graph view', exact: true }).click()
    await expect(graph.locator('.graph-note-links button')).toHaveCount(2)
    await expect(graph.locator('.graph-note-links')).toContainText('Companion')
    await expect(graph.locator('.graph-note-links')).not.toContainText('Index')
  } finally {
    await closeAndSaveVideo(launched, 'genoffice-wiki')
  }
})

test('wiki completion and sanitized note creation save valid literals and block links', async () => {
  test.setTimeout(150_000)
  const root = await mkdtemp(join(tmpdir(), 'nawa-wiki-create-e2e-'))
  const source = join(root, 'Index.md')
  await mkdir(join(root, 'sub'))
  await writeFile(join(root, 'sub', 'Target.md'), '# Target\n\n## Details\n')
  await writeFile(
    source,
    '# Index\n\n[[a:b|Create note]]\n\nEditable paragraph\n\nCompletion area\n',
  )
  const launched = await launchShell({
    onboardingSeen: true,
    videoDir: 'genoffice-wiki-create',
    openFile: source,
    settings: { defaultSaveDir: root },
  })
  try {
    const shell = await waitForPageWithUrl(launched.app, '/shell/out/renderer/')
    const index = await waitForPageWithUrl(launched.app, '://markdown/')
    await expect(index.locator('.wiki-link-unresolved:not(.wiki-alias-hidden)')).toBeVisible()
    await index
      .locator('[data-wiki-target="[[a:b|Create note]]"]:not(.wiki-alias-hidden)')
      .click({ modifiers: ['ControlOrMeta'] })
    await notePage(launched.app, 'a_b.md')
    expect(await readFile(join(root, 'a_b.md'), 'utf8')).toBe('')
    await shell.locator('.tab-item', { hasText: 'Index' }).click()
    await expect(shell.locator('.tab-item.active')).toContainText('Index')
    await expect(index.locator('.doc-editor')).toContainText('[[a_b|Create note]]')
    await index.locator('.doc-editor p', { hasText: 'Completion area' }).selectText()
    await expect
      .poll(() =>
        index.evaluate(() => {
          const editor = (document.querySelector('.doc-editor') as any)?.editor
          return editor?.state.doc.textBetween(
            editor.state.selection.from,
            editor.state.selection.to,
          )
        }),
      )
      .toBe('Completion area')
    await index.keyboard.type('[[Targ')
    await expect(index.locator('.wiki-suggest-item', { hasText: 'Target' })).toBeVisible()
    await index.locator('.wiki-suggest-item', { hasText: 'Target' }).click()
    await expect(index.locator('.doc-editor')).toContainText('[[sub/Target]]')
    await index.locator('.doc-editor p', { hasText: 'Editable paragraph' }).selectText()
    await expect
      .poll(() => index.evaluate(() => window.getSelection()?.toString()))
      .toBe('Editable paragraph')
    await index.getByRole('button', { name: 'Copy link to block', exact: true }).click()
    await expect(index.locator('.doc-editor')).toContainText(/Editable paragraph \^[a-z0-9-]+/)
    await expect
      .poll(() => launched.app.evaluate(({ clipboard }) => clipboard.readText()))
      .toMatch(/^\[\[Index#\^[a-z0-9-]+\]\]$/)
    await index.keyboard.press('ControlOrMeta+s')
    await expect(index.locator('.status-save')).toHaveText(/Saved/)
    const saved = await readFile(source, 'utf8')
    expect(saved).toContain('[[a_b|Create note]]')
    expect(saved).toContain('[[sub/Target]]')
    expect(saved).toMatch(/Editable paragraph \^[a-z0-9-]+/)
    await index.screenshot({ path: screenshotPath('genoffice-wiki-completion-save') })
  } finally {
    await closeAndSaveVideo(launched, 'genoffice-wiki-create')
  }
  const reopened = await launchShell({
    onboardingSeen: true,
    videoDir: 'genoffice-wiki-reopen',
    openFile: source,
    settings: { defaultSaveDir: root },
  })
  try {
    const page = await waitForPageWithUrl(reopened.app, '://markdown/')
    await expect(
      page.locator('[data-wiki-target="[[a_b|Create note]]"]:not(.wiki-alias-hidden)'),
    ).toHaveClass(/wiki-link-resolved/)
    await expect(page.locator('[data-wiki-target="[[sub/Target]]"]')).toHaveClass(
      /wiki-link-resolved/,
    )
    await expect(page.locator('.doc-editor')).toContainText(/Editable paragraph \^[a-z0-9-]+/)
    await page.screenshot({ path: screenshotPath('genoffice-wiki-reopen') })
  } finally {
    await closeAndSaveVideo(reopened, 'genoffice-wiki-reopen')
  }
})
