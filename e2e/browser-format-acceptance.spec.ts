// Modified for Nawa: real-browser import/edit/save/reopen acceptance for newly supported ODF formats.
import { test, expect } from '@playwright/test'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import JSZip from 'jszip'
import { odfFixture } from '../packages/odf2ooxml/tests/fixture'
import { encryptWorkbook } from '../apps/sheets/src/main/workbook-encryption'
import { buildEditFixture } from '../apps/sheets/tests/fixture-builder'
import { startBrowserEngine } from './browser-native-helpers'
import { screenshotPath } from './helpers'

for (const extension of [
  'odt',
  'ott',
  'odp',
  'otp',
  'ots',
  'ods',
  'xlsb',
  'xltx',
  'xltm',
] as const) {
  test(`browser .${extension} imports, edits, saves a modern copy and reopens without modifying the source`, async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const transportErrors: { channel: string; status: number }[] = []
    page.on('response', (response) => {
      if (response.status() >= 400 && /\/(?:rpc|event)(?:\?|$)/.test(response.url())) {
        const input = response.request().postDataJSON() as { channel?: string } | null
        transportErrors.push({ channel: input?.channel ?? 'unknown', status: response.status() })
      }
    })
    const root = await mkdtemp(join(tmpdir(), 'nawa-browser-formats-'))
    const mount = join(root, 'documents')
    await mkdir(mount)
    const kind = ['ots', 'ods', 'xlsb', 'xltx', 'xltm'].includes(extension)
      ? 'sheets'
      : ['odt', 'ott'].includes(extension)
        ? 'docs'
        : 'slides'
    const outputExtension =
      extension === 'xltm' ? 'xlsm' : kind === 'sheets' ? 'xlsx' : kind === 'docs' ? 'docx' : 'pptx'
    const name = `source.${extension}`
    const outputName = `edited.${outputExtension}`
    let original: Uint8Array
    if (extension === 'ots') {
      const zip = await JSZip.loadAsync(
        await readFile(resolve('apps/sheets/tests/fixtures/workbook-imports/basic.ods')),
      )
      zip.file('mimetype', 'application/vnd.oasis.opendocument.spreadsheet-template')
      zip.file(
        'META-INF/manifest.xml',
        (await zip.file('META-INF/manifest.xml')!.async('string')).replaceAll(
          'application/vnd.oasis.opendocument.spreadsheet',
          'application/vnd.oasis.opendocument.spreadsheet-template',
        ),
      )
      original = await zip.generateAsync({ type: 'uint8array' })
    } else if (extension === 'ods' || extension === 'xlsb') {
      original = await readFile(
        resolve(
          'apps/sheets/tests/fixtures/workbook-imports',
          extension === 'xlsb' ? 'any_sheets.xlsb' : 'basic.ods',
        ),
      )
    } else if (extension === 'xltx' || extension === 'xltm') {
      original = await readFile(
        resolve(
          'test-files',
          extension === 'xltx' ? 'modern-office-chat' : 'xltm-chat',
          `sample.${extension}`,
        ),
      )
    } else original = await odfFixture(extension)
    await writeFile(join(mount, name), original)
    const engine = await startBrowserEngine(root, mount)
    const marker = `Browser edited ${extension.toUpperCase()}`
    try {
      await page.goto(engine.url)
      await expect(page.locator('#connection-status')).toHaveText('Connected to this computer')
      await page.locator('#file-list').getByText(name, { exact: true }).click()
      const frameSelector = `iframe[title="Nawa ${kind}: ${name}"]`
      const editor = page.frameLocator(frameSelector)
      if (kind === 'docs') {
        const body = editor.locator('.ProseMirror').first()
        await expect(body).toContainText('Template report')
        await body.getByText('Footnote', { exact: true }).click()
        await page.keyboard.press('End')
        await page.keyboard.press('Enter')
        await page.keyboard.type(marker)
      } else if (kind === 'slides') {
        await expect(editor.locator('.stage-wrap canvas').first()).toBeVisible()
        const result = await editor.locator('body').evaluate(
          async (_body, text) =>
            window.slidesApi.addElement({
              slideIndex: 0,
              kind: 'textbox',
              xPx: 50,
              yPx: 500,
              wPx: 400,
              hPx: 60,
              fitWidthPx: 1280,
              text,
            }),
          marker,
        )
        expect(result?.sourceId).toBeTruthy()
      } else {
        await expect(editor.locator('.app-shell')).toHaveAttribute('aria-busy', 'false')
        await expect
          .poll(() =>
            editor.locator('body').evaluate(() =>
              [...document.querySelectorAll('#univer-container canvas')].some((item) => {
                const bounds = item.getBoundingClientRect()
                return bounds.width > 300 && bounds.height > 150
              }),
            ),
          )
          .toBe(true)
        const position = await editor.locator('body').evaluate(() => {
          const canvas = [...document.querySelectorAll('#univer-container canvas')].find((item) => {
            const bounds = item.getBoundingClientRect()
            return bounds.width > 300 && bounds.height > 150
          })
          const bounds = canvas?.getBoundingClientRect()
          return bounds ? { x: bounds.x + 89, y: bounds.y + 36 } : null
        })
        expect(position).not.toBeNull()
        const box = await page.locator(frameSelector).boundingBox()
        await page.mouse.click(box!.x + position!.x, box!.y + position!.y)
        await expect(editor.locator('[data-u-comp="defined-name"] input')).toHaveValue('A1')
        await page.keyboard.type(marker)
        await page.keyboard.press('Enter')
      }
      await expect(page.locator('#save')).toBeEnabled()
      await page.locator('#save-as').click()
      await page
        .getByLabel('Filename (a new file; existing files are not overwritten)')
        .fill(outputName)
      await page
        .locator('#modal-actions')
        .getByRole('button', { name: 'Save', exact: true })
        .click()
      await expect(page.locator('#notice')).toContainText(`Saved ${outputName}`, {
        timeout: 30_000,
      })
      const saved = await JSZip.loadAsync(await readFile(join(mount, outputName)))
      const part =
        kind === 'docs'
          ? 'word/document.xml'
          : kind === 'slides'
            ? 'ppt/slides/slide1.xml'
            : 'xl/worksheets/sheet1.xml'
      const savedText =
        kind === 'sheets'
          ? (
              await Promise.all(
                Object.keys(saved.files)
                  .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
                  .map((name) => saved.file(name)!.async('string')),
              )
            ).join('\n')
          : await saved.file(part)!.async('string')
      expect(savedText).toContain(marker)
      if (kind === 'sheets')
        if (['ots', 'ods'].includes(extension))
          expect(await saved.file(part)!.async('string')).toContain('<f>SUM(A1:B1)</f>')
      if (extension === 'xltm') {
        const sourceZip = await JSZip.loadAsync(original)
        expect(await saved.file('xl/vbaProject.bin')!.async('nodebuffer')).toEqual(
          await sourceZip.file('xl/vbaProject.bin')!.async('nodebuffer'),
        )
      }
      expect(await readFile(join(mount, name))).toEqual(Buffer.from(original))
      await page.reload()
      await expect(page.locator('#connection-status')).toHaveText('Connected to this computer')
      await page.locator('#file-list').getByText(outputName, { exact: true }).click()
      const reopened = page.frameLocator(`iframe[title="Nawa ${kind}: ${outputName}"]`)
      if (kind === 'docs')
        await expect(reopened.locator('.ProseMirror').first()).toContainText(marker)
      else if (kind === 'slides')
        await expect(reopened.locator('.stage-wrap canvas').first()).toBeVisible()
      else await expect(reopened.locator('.app-shell')).toHaveAttribute('aria-busy', 'false')
      await page.screenshot({ path: screenshotPath(`browser-format-${extension}`) })
      expect(transportErrors).toEqual([])
    } finally {
      await page.goto('about:blank')
      await engine.stop()
    }
  })
}

for (const extension of ['xlsx', 'xlsm', 'xltx', 'xltm']) {
  test(`browser rejects encrypted .${extension} explicitly without exposing desktop password controls`, async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const root = await mkdtemp(join(tmpdir(), 'nawa-browser-encrypted-'))
    const mount = join(root, 'documents')
    await mkdir(mount)
    const name = `protected.${extension}`
    const original = encryptWorkbook(await buildEditFixture(), 'fixture-password')
    await writeFile(join(mount, name), original)
    const engine = await startBrowserEngine(root, mount)
    try {
      await page.goto(engine.url)
      await page.locator('#file-list').getByText(name, { exact: true }).click()
      await expect(page.locator('#notice')).toContainText('desktop editor', { timeout: 30_000 })
      await expect(page.locator('iframe')).toHaveCount(0)
      expect(await readFile(join(mount, name))).toEqual(original)
    } finally {
      await page.goto('about:blank')
      await engine.stop()
    }
  })
}
