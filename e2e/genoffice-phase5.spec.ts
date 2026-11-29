// Modified for Nawa: ODF document/template import, edit, new-copy save and reopening.
import { test, expect } from '@playwright/test'
import { mkdtemp, readFile, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import JSZip from 'jszip'
import { odfFixture } from '../packages/odf2ooxml/tests/fixture'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl, screenshotPath } from './helpers'

for (const extension of ['odt', 'ott', 'odp', 'otp', 'ots'] as const) {
  test(`.${extension} imports, edits and saves a modern copy without overwriting originals`, async () => {
    test.setTimeout(120_000)
    const root = await mkdtemp(join(tmpdir(), 'nawa-odf-e2e-'))
    const kind =
      extension === 'ots'
        ? 'sheets'
        : extension === 'odt' || extension === 'ott'
          ? 'docs'
          : 'slides'
    const target = kind === 'docs' ? 'docx' : kind === 'slides' ? 'pptx' : 'xlsx'
    const source = join(root, `template.${extension.toUpperCase()}`)
    const sibling = join(root, `template.${target}`)
    const output = join(root, `edited.${target}`)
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
    } else original = await odfFixture(extension)
    await writeFile(source, original)
    await writeFile(sibling, 'Existing sibling must survive')
    const marker = `Edited ${extension.toUpperCase()} copy`
    let launched = await launchShell({
      onboardingSeen: true,
      openFile: source,
      videoDir: `odf-${extension}`,
      env: { NAWA_LIBREOFFICE_PATH: join(root, 'missing-converter') },
    })
    let closed = false
    try {
      const page = await waitForPageWithUrl(launched.app, `://${kind}/`)
      if (kind === 'docs') {
        const editor = page.locator('.ProseMirror').first()
        await expect(editor).toContainText('Template report')
        await expect(editor.locator('table')).toHaveCount(1)
        await expect(editor.locator('img')).not.toHaveCount(0)
        await editor.getByText('Footnote', { exact: true }).click()
        await page.keyboard.press('End')
        await page.keyboard.press('Enter')
        await page.keyboard.type(marker)
      } else if (kind === 'slides') {
        await expect(page.locator('.stage-wrap canvas').first()).toBeVisible()
        const result = await page.evaluate(
          async (text) =>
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
        await expect(page.getByText('Data', { exact: true }).first()).toBeVisible()
        await page.waitForFunction(
          () =>
            [...document.querySelectorAll('canvas')].some((item) => {
              const bounds = item.getBoundingClientRect()
              return bounds.width > 500 && bounds.height > 300
            }),
          null,
          { timeout: 30_000 },
        )
        const position = await page.evaluate(() => {
          const canvas = [...document.querySelectorAll('canvas')].find((item) => {
            const bounds = item.getBoundingClientRect()
            return bounds.width > 500 && bounds.height > 300
          })
          const bounds = canvas?.getBoundingClientRect()
          return bounds ? { x: bounds.x + 89, y: bounds.y + 36 } : null
        })
        expect(position).not.toBeNull()
        await page.mouse.click(position!.x, position!.y)
        await expect(page.locator('[data-u-comp="defined-name"] input')).toHaveValue('A1')
        await page.keyboard.type(marker)
        await page.keyboard.press('Enter')
      }
      await page.screenshot({ path: screenshotPath(`genoffice-odf-${extension}`) })
      await launched.app.evaluate(({ dialog }, selected) => {
        dialog.showSaveDialog = (async () => ({
          canceled: false,
          filePath: selected,
        })) as typeof dialog.showSaveDialog
      }, output)
      if (kind === 'slides') {
        const saved = await page.evaluate(() => window.slidesApi.save())
        expect(saved).not.toBeNull()
      } else {
        await launched.app.evaluate(
          ({ webContents }, args) => {
            webContents
              .getAllWebContents()
              .find((item) => item.getURL().includes(`://${args.kind}/`))
              ?.send(args.channel, 'save')
          },
          { kind, channel: kind === 'docs' ? 'menu:command' : 'menu:action' },
        )
      }
      await expect
        .poll(async () => {
          try {
            return (await stat(output)).size
          } catch {
            return 0
          }
        })
        .toBeGreaterThan(0)
      const saved = await JSZip.loadAsync(await readFile(output))
      const part =
        kind === 'docs'
          ? 'word/document.xml'
          : kind === 'slides'
            ? 'ppt/slides/slide1.xml'
            : 'xl/worksheets/sheet1.xml'
      const xml = await saved.file(part)!.async('string')
      expect(xml).toContain(marker)
      if (kind === 'sheets') {
        expect(xml).toContain('<f>SUM(A1:B1)</f>')
        expect(xml).not.toContain('of:=')
      }
      expect(await readFile(source)).toEqual(Buffer.from(original))
      expect(await readFile(sibling, 'utf8')).toBe('Existing sibling must survive')
      await closeAndSaveVideo(launched, `odf-${extension}`)
      closed = true
      launched = await launchShell({
        onboardingSeen: true,
        openFile: output,
        videoDir: `odf-${extension}-reopen`,
      })
      closed = false
      const reopened = await waitForPageWithUrl(launched.app, `://${kind}/`)
      if (kind === 'docs')
        await expect(reopened.locator('.ProseMirror').first()).toContainText(marker)
      else if (kind === 'slides')
        await expect(reopened.locator('.stage-wrap canvas').first()).toBeVisible()
      else {
        await expect(reopened.getByText('Data', { exact: true }).first()).toBeVisible()
        await reopened.waitForFunction(
          () =>
            [...document.querySelectorAll('canvas')].some((item) => {
              const bounds = item.getBoundingClientRect()
              return bounds.width > 500 && bounds.height > 300
            }),
          null,
          { timeout: 30_000 },
        )
        await expect(reopened.locator('[data-u-comp="defined-name"] input')).toHaveValue('A1')
        await reopened.evaluate(
          () =>
            new Promise<void>((done) =>
              requestAnimationFrame(() => requestAnimationFrame(() => done())),
            ),
        )
      }
      await reopened.screenshot({ path: screenshotPath(`genoffice-odf-${extension}-reopen`) })
    } finally {
      if (!closed) await closeAndSaveVideo(launched, `odf-${extension}-final`)
    }
  })
}
