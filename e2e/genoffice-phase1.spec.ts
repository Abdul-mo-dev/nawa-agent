import { test, expect } from '@playwright/test'
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { buildBlankDocx } from '../packages/docx-engine/src/index'
import { buildEditFixture } from '../apps/sheets/tests/fixture-builder'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl, screenshotPath } from './helpers'

test('mail merge previews recipient data and exports without changing the template', async () => {
  test.setTimeout(180_000)
  const dir = await mkdtemp(join(tmpdir(), 'nawa-mailings-e2e-'))
  const template = join(dir, 'template.docx'),
    source = join(dir, 'recipients.csv')
  const letters = join(dir, 'letters'),
    combined = join(dir, 'combined.docx')
  await mkdir(letters)
  await writeFile(join(letters, 'Ada.docx'), 'keep existing')
  const zip = await JSZip.loadAsync(await buildBlankDocx())
  zip.file(
    'word/document.xml',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t xml:space="preserve">Hello </w:t></w:r><w:fldSimple w:instr=" MERGEFIELD Name "><w:r><w:rPr><w:b/></w:rPr><w:t>«Name»</w:t></w:r></w:fldSimple><w:r><w:t>!</w:t></w:r></w:p><w:sectPr/></w:body></w:document>',
  )
  const original = await zip.generateAsync({ type: 'nodebuffer' })
  await writeFile(template, original)
  await writeFile(source, 'Name,City\nAda,Tokyo\nAda,Kyoto\nGrace,Osaka\n')
  const launched = await launchShell({
    onboardingSeen: true,
    videoDir: 'genoffice-mailings',
    openFile: template,
  })
  try {
    await launched.app.evaluate(
      ({ dialog }, paths) => {
        dialog.showOpenDialog = (async (_window: unknown, options: { properties?: string[] }) => ({
          canceled: false,
          filePaths: [
            options?.properties?.includes('openDirectory') ? paths.letters : paths.source,
          ],
        })) as typeof dialog.showOpenDialog
        dialog.showSaveDialog = (async () => ({
          canceled: false,
          filePath: paths.combined,
        })) as typeof dialog.showSaveDialog
      },
      { source, letters, combined },
    )
    const docs = await waitForPageWithUrl(launched.app, '://docs/')
    await expect(docs.locator('.ProseMirror').first()).toContainText('Hello')
    await docs.locator('.ribbon-tab', { hasText: 'Mailings' }).click()
    await docs.getByRole('button', { name: 'Start Mail Merge', exact: true }).click()
    const panel = docs.getByRole('dialog', { name: 'Mail Merge', exact: true })
    await panel.getByRole('button', { name: 'Select Recipient List…', exact: true }).click()
    await expect(panel.locator('.mailmerge-preview')).toContainText('Hello Ada!')
    await panel.getByRole('button', { name: 'Next', exact: true }).click()
    await panel.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(panel.locator('.mailmerge-preview')).toContainText('Hello Grace!')
    await docs.screenshot({ path: screenshotPath('genoffice-mail-merge-preview') })
    await panel.getByRole('button', { name: 'Finish & Merge', exact: true }).click()
    await expect(panel.locator('.mailmerge-done')).toHaveText('3 documents merged')
    expect((await readdir(letters)).sort()).toEqual([
      'Ada-2.docx',
      'Ada-3.docx',
      'Ada.docx',
      'Grace.docx',
    ])
    expect(await readFile(join(letters, 'Ada.docx'), 'utf8')).toBe('keep existing')
    const letter = await JSZip.loadAsync(await readFile(join(letters, 'Grace.docx')))
    const xml = await letter.file('word/document.xml')!.async('string')
    expect(xml).toContain('Grace')
    expect(xml).toContain('<w:b')
    expect(xml).not.toContain('MERGEFIELD')
    await panel.getByLabel('One document for all records', { exact: true }).check()
    await panel.getByRole('button', { name: 'Finish & Merge', exact: true }).click()
    await expect(panel.locator('.mailmerge-done')).toHaveText('1 document merged')
    const all = await JSZip.loadAsync(await readFile(combined))
    const allXml = await all.file('word/document.xml')!.async('string')
    expect(allXml.match(/Ada/g) ?? []).toHaveLength(2)
    expect(allXml).toContain('Grace')
    expect(allXml).toContain('pageBreakBefore')
    expect(allXml).not.toContain('MERGEFIELD')
    await panel.getByRole('button', { name: 'City', exact: true }).click()
    await expect(panel.locator('.mailmerge-preview')).toContainText('Osaka')
    expect(await readFile(template)).toEqual(original)
    await expect(docs.locator('.ProseMirror').first()).toContainText('«Name»')
  } finally {
    await closeAndSaveVideo(launched, 'genoffice-mailings')
  }
})

test('spreadsheet cell and note pictures save and reopen with their media', async () => {
  test.setTimeout(180_000)
  const dir = await mkdtemp(join(tmpdir(), 'nawa-cell-images-e2e-'))
  const workbook = join(dir, 'images.xlsx'),
    photo = join(dir, 'photo.png')
  await writeFile(workbook, await buildEditFixture())
  await writeFile(
    photo,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    ),
  )
  const launched = await launchShell({
    onboardingSeen: true,
    videoDir: 'genoffice-cell-images',
    openFile: workbook,
    env: { NAWA_DEBUG_HOOKS: '1' },
  })
  try {
    const sheets = await waitForPageWithUrl(launched.app, '://sheets/')
    await sheets.waitForFunction(() =>
      Boolean((window as any).__nawaDebug?.univerAPI.getActiveWorkbook()),
    )
    await sheets.getByRole('button', { name: 'Insert', exact: true }).click()
    await sheets.getByRole('button', { name: 'Icons', exact: true }).click()
    const icons = sheets.getByRole('dialog', { name: 'Icons', exact: true })
    await icons.locator('.icons-grid button').first().click()
    await expect(sheets.locator('.xlsx-image').first()).toBeVisible()
    await sheets.locator('.xlsx-image').first().click({ button: 'right' })
    await sheets.getByRole('button', { name: 'Embed Image in Cell', exact: true }).click()
    await expect(sheets.locator('.xlsx-cell-image img')).toBeVisible()
    await sheets.evaluate(() =>
      (window as any).__nawaDebug.univerAPI
        .getActiveWorkbook()
        .getActiveSheet()
        .getRange(5, 3, 1, 1)
        .activate(),
    )
    await sheets.getByRole('button', { name: 'Review', exact: true }).click()
    await sheets.getByRole('button', { name: 'Notes', exact: true }).click()
    const chooser = sheets.waitForEvent('filechooser')
    await sheets.getByRole('option', { name: 'Insert picture', exact: true }).click()
    await (await chooser).setFiles(photo)
    await expect(sheets.locator('.status-bar')).toContainText('picture', { ignoreCase: true })
    await sheets.getByRole('button', { name: 'Notes', exact: true }).click()
    await sheets.getByRole('option', { name: 'Note pictures', exact: true }).click()
    await expect(sheets.locator('.note-pictures-pane .np-image')).toBeVisible()
    await expect
      .poll(() =>
        sheets
          .locator('.note-pictures-pane .np-image')
          .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
      )
      .toBe(true)
    await sheets.screenshot({ path: screenshotPath('genoffice-sheet-pictures') })
    await launched.app.evaluate(({ webContents }) => {
      webContents
        .getAllWebContents()
        .find((w) => w.getURL().includes('://sheets/'))
        ?.send('menu:action', 'save')
    })
    await expect(async () => {
      const saved = await JSZip.loadAsync(await readFile(workbook))
      expect(saved.file('xl/richData/rdrichvalue.xml')).toBeTruthy()
      const vml = await Promise.all(saved.file(/\.vml$/).map((f) => f.async('string')))
      expect(vml.join('')).toContain('type="frame"')
    }).toPass({ timeout: 30_000 })
    await expect(sheets.locator('.xlsx-cell-image img')).toBeVisible()
    await expect(sheets.locator('.note-pictures-pane .np-image')).toBeVisible()
    await expect
      .poll(() =>
        sheets
          .locator('.note-pictures-pane .np-image')
          .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
      )
      .toBe(true)
  } finally {
    await closeAndSaveVideo(launched, 'genoffice-cell-images')
  }
  const reopened = await launchShell({
    onboardingSeen: true,
    videoDir: 'genoffice-cell-images-reopen',
    openFile: workbook,
  })
  try {
    const sheets = await waitForPageWithUrl(reopened.app, '://sheets/')
    await expect(sheets.locator('.xlsx-cell-image img')).toBeVisible()
    const imageBox = await sheets.locator('.xlsx-cell-image img').boundingBox()
    if (!imageBox) throw new Error('cell image has no rendered box')
    await sheets.mouse.dblclick(imageBox.x + imageBox.width / 2, imageBox.y + imageBox.height / 2)
    await expect(sheets.locator('[data-imgview-close]')).toBeVisible()
    await sheets.locator('[data-imgview-close]').click()
    await sheets.getByRole('button', { name: 'Review', exact: true }).click()
    await sheets.getByRole('button', { name: 'Notes', exact: true }).click()
    await sheets.getByRole('option', { name: 'Note pictures', exact: true }).click()
    await expect(sheets.locator('.note-pictures-pane .np-image')).toBeVisible()
    await expect
      .poll(() =>
        sheets
          .locator('.note-pictures-pane .np-image')
          .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
      )
      .toBe(true)
  } finally {
    await closeAndSaveVideo(reopened, 'genoffice-cell-images-reopen')
  }
})
