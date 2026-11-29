// Modified for Nawa: encrypted workbook UI, recovery, Save As, cancellation and source conflict checks.
import { test, expect, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import JSZip from 'jszip'
import { buildEditFixture } from '../apps/sheets/tests/fixture-builder'
import {
  decryptWorkbook,
  encryptWorkbook,
  isEncryptedWorkbook,
} from '../apps/sheets/src/main/workbook-encryption'
import { workbookSaveRequestSchema } from '../apps/sheets/src/shared/desktop-api'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl, screenshotPath } from './helpers'

async function waitForWorkbook(page: Page) {
  await expect(page.getByText('Data', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
  await page.waitForFunction(() =>
    [...document.querySelectorAll('canvas')].some((canvas) => {
      const bounds = canvas.getBoundingClientRect()
      return bounds.width > 500 && bounds.height > 300
    }),
  )
  const autosave = page.locator('.autosave-toggle input')
  if (await autosave.isChecked()) await page.locator('.autosave-toggle').click()
}
async function unlock(page: Page, password: string) {
  const dialog = page.getByRole('dialog', { name: 'Open encrypted workbook' })
  await expect(dialog).toBeVisible()
  await dialog.screenshot({ path: screenshotPath('genoffice-workbook-password-dialog') })
  await dialog.locator('input[type="password"]').fill(password)
  await dialog.getByRole('button', { name: 'OK', exact: true }).click()
}
async function changePassword(page: Page, password: string) {
  await page.getByRole('button', { name: 'Workbook password…', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Workbook password…', exact: true })
  await dialog.locator('input').nth(0).fill(password)
  await dialog.locator('input').nth(1).fill(password)
  await dialog.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(dialog).toBeHidden()
}
function emptySave(sessionId: string, mode: 'save' | 'save-as' = 'save') {
  return workbookSaveRequestSchema.parse({
    sessionId,
    mode,
    encryptionChanged: true,
    edits: [],
    structuralOps: [],
    chartEdits: [],
    visualEdits: [],
    visualAdditions: [],
    tableAdditions: [],
    pivotAdditions: [],
    sheetOps: [],
    sheetOrder: [],
    filterStates: [],
    hyperlinkEdits: [],
    cfStates: [],
    dvStates: [],
    pageSetupStates: [],
    noteStates: [],
    formulaValues: [],
    pivotCacheRefreshPaths: [],
    pivotRefreshUpdates: [],
    sheetProtections: [],
    sparklineAdditions: [],
    definedNamesState: null,
  })
}
test('encrypted editor retries passwords, saves edits with a changed password, and removes it on a password-only save', async () => {
  test.setTimeout(150_000)
  const root = await mkdtemp(join(tmpdir(), 'nawa-encryption-ui-'))
  const source = join(root, 'protected.xlsx')
  await writeFile(source, encryptWorkbook(await buildEditFixture(), 'initial-secret'))
  let launched = await launchShell({
    onboardingSeen: true,
    openFile: source,
    videoDir: 'encryption-ui',
  })
  let closed = false
  try {
    let page = await waitForPageWithUrl(launched.app, '://sheets/')
    await unlock(page, 'wrong-secret')
    await expect(page.getByRole('alert')).toContainText('Incorrect password')
    await unlock(page, 'initial-secret')
    await waitForWorkbook(page)
    const position = await page.evaluate(() => {
      const canvas = [...document.querySelectorAll('canvas')].find((item) => {
        const rect = item.getBoundingClientRect()
        return rect.width > 500 && rect.height > 300
      })
      const bounds = canvas!.getBoundingClientRect()
      return { x: bounds.x + 89, y: bounds.y + 36 }
    })
    await page.mouse.click(position.x, position.y)
    await expect(page.locator('[data-u-comp="defined-name"] input')).toHaveValue('A1')
    await page.keyboard.type('Encrypted edited value')
    await page.keyboard.press('Enter')
    await changePassword(page, 'changed-secret')
    await expect(page.locator('.status-msg')).toContainText('Save to apply')
    await page.screenshot({ path: screenshotPath('genoffice-workbook-password-pending') })
    await launched.app.evaluate(({ webContents }) => {
      webContents
        .getAllWebContents()
        .find((item) => item.getURL().includes('://sheets/'))
        ?.send('menu:action', 'save')
    })
    await expect
      .poll(
        async () => {
          try {
            const zip = await JSZip.loadAsync(
              await decryptWorkbook(await readFile(source), 'changed-secret'),
            )
            return await zip.file('xl/worksheets/sheet1.xml')!.async('string')
          } catch {
            return ''
          }
        },
        { timeout: 30_000 },
      )
      .toContain('Encrypted edited value')
    const zip = await JSZip.loadAsync(
      await decryptWorkbook(await readFile(source), 'changed-secret'),
    )
    expect(await zip.file('xl/worksheets/sheet1.xml')!.async('string')).toContain('SUM(C1:C2)')
    expect(await zip.file('customXml/item1.xml')!.async('string')).toContain('must-survive')
    await closeAndSaveVideo(launched, 'encryption-ui')
    closed = true
    launched = await launchShell({
      onboardingSeen: true,
      openFile: source,
      videoDir: 'encryption-ui-reopen',
    })
    closed = false
    page = await waitForPageWithUrl(launched.app, '://sheets/')
    await unlock(page, 'changed-secret')
    await waitForWorkbook(page)
    await changePassword(page, '')
    await launched.app.evaluate(({ webContents }) => {
      webContents
        .getAllWebContents()
        .find((item) => item.getURL().includes('://sheets/'))
        ?.send('menu:action', 'save')
    })
    await expect
      .poll(async () => isEncryptedWorkbook(await readFile(source)), { timeout: 30_000 })
      .toBe(false)
    const unprotected = await JSZip.loadAsync(await readFile(source))
    expect(await unprotected.file('xl/worksheets/sheet1.xml')!.async('string')).toContain(
      'Encrypted edited value',
    )
    await page.screenshot({ path: screenshotPath('genoffice-workbook-password-removed') })
  } finally {
    if (!closed) await closeAndSaveVideo(launched, 'encryption-ui-final')
  }
})

test('main-process password intents encrypt recovery and Save As, preserve source guards and deny encrypted merge sources', async () => {
  test.setTimeout(120_000)
  const root = await mkdtemp(join(tmpdir(), 'nawa-encryption-native-'))
  const source = join(root, 'book.xlsx')
  const output = join(root, 'copy.xlsx')
  const plain = await buildEditFixture()
  await writeFile(source, plain)
  const launched = await launchShell({
    onboardingSeen: true,
    openFile: source,
    videoDir: 'encryption-native',
  })
  try {
    const page = await waitForPageWithUrl(launched.app, '://sheets/')
    await waitForWorkbook(page)
    const opened = await page.evaluate((path) => window.desktopApi.reopenWorkbook(path), source)
    expect(opened).not.toBeNull()
    const session = opened!
    await page.evaluate(
      ({ id, password }) => window.desktopApi.setWorkbookPassword!(id, password),
      { id: session.sessionId, password: 'new-secret' },
    )
    const request = emptySave(session.sessionId)
    expect(
      await page.evaluate((payload) => window.desktopApi.writeWorkbookRecovery(payload), request),
    ).toEqual({ ok: true })
    const recovery = join(
      launched.userDataDir,
      'sheets-autosave',
      `${createHash('sha1').update(source).digest('hex').slice(0, 16)}.xlsx`,
    )
    expect(isEncryptedWorkbook(await readFile(recovery))).toBe(true)
    const recoveredZip = await JSZip.loadAsync(
      await decryptWorkbook(await readFile(recovery), 'new-secret'),
    )
    expect(await recoveredZip.file('xl/worksheets/sheet1.xml')!.async('string')).toContain(
      'SUM(C1:C2)',
    )
    expect(await recoveredZip.file('customXml/item1.xml')!.async('string')).toContain(
      'must-survive',
    )
    expect(await readFile(source)).toEqual(plain)
    const saved = await page.evaluate(
      (payload) => window.desktopApi.saveWorkbookEdits(payload),
      request,
    )
    expect(saved.canceled).toBe(false)
    if (saved.canceled) throw new Error('Save canceled')
    expect(saved.file.passwordProtected).toBe(true)
    expect(saved.file.passwordChangePending).toBe(false)
    expect(saved.file.sha256).toBe(
      createHash('sha256')
        .update(await readFile(source))
        .digest('hex'),
    )
    expect(JSON.stringify(saved)).not.toContain('new-secret')
    await expect(
      page.evaluate((path) => window.desktopApi.openWorkbooksForMerge([path]), source),
    ).rejects.toThrow(/encrypted workbook/i)
    // A pending removal must keep recovery encrypted with the current disk key.
    await page.evaluate(
      (id) => window.desktopApi.setWorkbookPassword!(id, null),
      saved.file.sessionId,
    )
    expect(
      await page.evaluate(
        (payload) => window.desktopApi.writeWorkbookRecovery(payload),
        emptySave(saved.file.sessionId),
      ),
    ).toEqual({ ok: true })
    expect(isEncryptedWorkbook(await readFile(recovery))).toBe(true)
    await decryptWorkbook(await readFile(recovery), 'new-secret')
    await page.evaluate(
      (id) => window.desktopApi.setWorkbookPassword!(id, 'new-secret'),
      saved.file.sessionId,
    )
    // An external edit is still detected using the encrypted disk digest, never the plain snapshot digest.
    const external = encryptWorkbook(plain, 'external-secret')
    await writeFile(source, external)
    const requestWithEdit = workbookSaveRequestSchema.parse({
      ...emptySave(saved.file.sessionId),
      encryptionChanged: false,
      edits: [
        {
          sheetId: saved.file.sheets[0]!.id,
          row: 0,
          column: 0,
          value: 'Save As edit',
          writeValue: true,
        },
      ],
    })
    await expect(
      page.evaluate((payload) => window.desktopApi.saveWorkbookEdits(payload), requestWithEdit),
    ).rejects.toThrow(/changed|modified/i)
    await launched.app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: path,
      })) as typeof dialog.showSaveDialog
    }, output)
    const copy = await page.evaluate(
      (payload) => window.desktopApi.saveWorkbookEdits({ ...payload, mode: 'save-as' }),
      requestWithEdit,
    )
    expect(copy.canceled).toBe(false)
    expect(await readFile(source)).toEqual(external)
    const zip = await JSZip.loadAsync(await decryptWorkbook(await readFile(output), 'new-secret'))
    expect(await zip.file('xl/worksheets/sheet1.xml')!.async('string')).toContain('Save As edit')
  } finally {
    await closeAndSaveVideo(launched, 'encryption-native')
  }
})

test('canceling an encrypted open leaves the source untouched', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nawa-encryption-cancel-'))
  const source = join(root, 'cancel.xlsx')
  const original = encryptWorkbook(await buildEditFixture(), 'secret')
  await writeFile(source, original)
  const launched = await launchShell({
    onboardingSeen: true,
    openFile: source,
    videoDir: 'encryption-cancel',
  })
  try {
    const page = await waitForPageWithUrl(launched.app, '://sheets/')
    const dialog = page.getByRole('dialog', { name: 'Open encrypted workbook' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(dialog).toBeHidden()
    expect(await readFile(source)).toEqual(original)
    await expect(page.getByRole('button', { name: 'Workbook password…', exact: true })).toHaveCount(
      0,
    )
  } finally {
    await closeAndSaveVideo(launched, 'encryption-cancel')
  }
})

for (const extension of ['xlsm', 'xltm', 'xltx'] as const) {
  test(`encrypted .${extension} Save As preserves the package type and embedded VBA bytes`, async () => {
    test.setTimeout(90_000)
    const root = await mkdtemp(join(tmpdir(), 'nawa-encrypted-template-'))
    const fixture = resolve(
      'test-files',
      extension === 'xltx' ? 'modern-office-chat' : `${extension}-chat`,
      `sample.${extension}`,
    )
    const originalZip = await JSZip.loadAsync(await readFile(fixture))
    const source = join(root, `source.${extension}`)
    const output = join(root, `copy.${extension}`)
    const original = encryptWorkbook(await readFile(fixture), 'template-secret')
    await writeFile(source, original)
    const launched = await launchShell({
      onboardingSeen: true,
      openFile: source,
      videoDir: `encryption-${extension}`,
    })
    try {
      const page = await waitForPageWithUrl(launched.app, '://sheets/')
      await unlock(page, 'template-secret')
      await expect(
        page.getByRole('button', { name: 'Workbook password…', exact: true }),
      ).toBeVisible()
      await expect(page.locator('.app-shell')).toHaveAttribute('aria-busy', 'false')
      await launched.app.evaluate(({ dialog }, path) => {
        dialog.showSaveDialog = (async () => ({
          canceled: false,
          filePath: path,
        })) as typeof dialog.showSaveDialog
      }, output)
      await page.getByRole('button', { name: /^Save As/ }).click()
      await expect
        .poll(
          async () => {
            try {
              return isEncryptedWorkbook(await readFile(output))
            } catch {
              return (await page.locator('.status-msg').textContent()) ?? 'Output not written'
            }
          },
          { timeout: 30_000 },
        )
        .toBe(true)
      const zip = await JSZip.loadAsync(
        await decryptWorkbook(await readFile(output), 'template-secret'),
      )
      const type =
        extension === 'xlsm'
          ? 'application/vnd.ms-excel.sheet.macroEnabled.main+xml'
          : extension === 'xltm'
            ? 'application/vnd.ms-excel.template.macroEnabled.main+xml'
            : 'application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml'
      expect(await zip.file('[Content_Types].xml')!.async('string')).toContain(type)
      if (extension !== 'xltx')
        expect(await zip.file('xl/vbaProject.bin')!.async('nodebuffer')).toEqual(
          await originalZip.file('xl/vbaProject.bin')!.async('nodebuffer'),
        )
      expect(await readFile(source)).toEqual(original)
    } finally {
      await closeAndSaveVideo(launched, `encryption-${extension}`)
    }
  })
}
