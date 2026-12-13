// Modified for Nawa: product branding and upgrade compatibility.
import { test, expect } from '@playwright/test'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strings } from '../apps/shell/src/renderer/src/strings'
import {
  launchShell,
  closeAndSaveVideo,
  screenshotPath,
  closeSettingsPage,
  openSettingsPage,
} from './helpers'

test('offers shipped languages and mirrors Arabic interface layout when switching languages', async () => {
  const launched = await launchShell({
    onboardingSeen: true,
    settings: { language: 'fr' },
    env: { NAWA_LANG: '' },
    videoDir: 'ui-languages',
  })
  const { page, userDataDir } = launched
  try {
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
    expect(await page.evaluate(() => window.aiOffice.getLanguage())).toBe('en')
    await page.getByTestId('shell-destination-files').click()
    const fileSelectors = ['.nawa-files-header-actions', '.nawa-files-tree-view']
    const originalFileLayout = await Promise.all(
      fileSelectors.map((selector) => page.locator(selector).boundingBox()),
    )
    let settingsPage = await openSettingsPage(launched, { section: 'general' })

    const layoutLocators = () => [
      ...['.tab-strip', '.nawa-shell-rail', '.nawa-shell-main', '#shell-section-panel'].map(
        (selector) => ({ selector, locator: page.locator(selector) }),
      ),
      ...['.set-nav', '.set-pane', '.set-window-caption'].map((selector) => ({
        selector,
        locator: settingsPage.locator(selector),
      })),
    ]
    const originalLayout = await Promise.all(
      layoutLocators().map(({ locator }) => locator.boundingBox()),
    )

    let current: 'en' | 'ja' | 'ar' = 'en'
    for (const next of ['ja', 'ar', 'en'] as const) {
      await settingsPage
        .getByRole('button', { name: strings[current].language, exact: true })
        .click()
      await expect(settingsPage.getByRole('listbox').getByRole('option')).toHaveText([
        'العربية',
        'English',
        '日本語',
      ])
      const label = { en: 'English', ja: '日本語', ar: 'العربية' }[next]
      await settingsPage.getByRole('option', { name: label, exact: true }).click()
      await expect(page.locator('html')).toHaveAttribute(
        'lang',
        { en: 'en-US', ja: 'ja-JP', ar: 'ar-SA' }[next],
      )
      await expect(page.locator('html')).toHaveAttribute('dir', next === 'ar' ? 'rtl' : 'ltr')
      for (const [index, { selector, locator }] of layoutLocators().entries()) {
        const box = await locator.boundingBox()
        expect(box, `${selector} is visible in ${next}`).not.toBeNull()
        if (next !== 'ar') {
          expect(box!.x, `${selector} restores its horizontal position in ${next}`).toBeCloseTo(
            originalLayout[index]!.x,
            0,
          )
          expect(box!.width, `${selector} restores its width in ${next}`).toBeCloseTo(
            originalLayout[index]!.width,
            0,
          )
        }
      }
      const nav = (await page.locator('.nawa-shell-rail').boundingBox())!
      const content = (await page.locator('.nawa-shell-main').boundingBox())!
      const settingsNav = (await settingsPage.locator('.set-nav').boundingBox())!
      const settingsPane = (await settingsPage.locator('.set-pane').boundingBox())!
      const caption = (await settingsPage.locator('.set-window-caption').boundingBox())!
      expect(next === 'ar' ? nav.x > content.x : nav.x < content.x).toBe(true)
      expect(next === 'ar' ? settingsNav.x > settingsPane.x : settingsNav.x < settingsPane.x).toBe(
        true,
      )
      expect(settingsNav.y).toBeCloseTo(settingsPane.y, 0)
      expect(settingsNav.y).toBeGreaterThanOrEqual(caption.y + caption.height - 1)
      const textDirection = next === 'ar' ? 'rtl' : 'ltr'
      await expect(settingsPage.locator('.set-window-caption')).toHaveCSS(
        'direction',
        textDirection,
      )
      await expect(settingsPage.locator('.set-field-label').first()).toHaveCSS(
        'direction',
        textDirection,
      )
      await expect(settingsPage.locator('.set-dd .gs-dd-value').first()).toHaveCSS(
        'direction',
        textDirection,
      )
      if (next !== 'ja') {
        await page.screenshot({ path: screenshotPath(`ui-layout-${next}`) })
        await settingsPage.screenshot({ path: screenshotPath(`ui-settings-tabs-${next}`) })
      }
      await expect
        .poll(
          async () =>
            JSON.parse(await readFile(join(userDataDir, 'app-settings.json'), 'utf8')).language,
        )
        .toBe(next)
      await closeSettingsPage(launched, settingsPage)
      await expect(page.getByTestId('shell-destination-files')).toHaveAttribute(
        'aria-expanded',
        'true',
      )
      await expect(page.locator('.ex-files-screen')).toBeVisible()
      await expect(page.locator('.ex-new-button, .ex-file-list')).toHaveCount(0)
      const addButton = (await page.getByTestId('shell-files-add').boundingBox())!
      const indexButton = (await page
        .locator('.nawa-files-header-actions .nawa-index-selected')
        .boundingBox())!
      const recentButton = (await page.getByTestId('shell-files-recent').boundingBox())!
      expect(next === 'ar' ? indexButton.x < addButton.x : indexButton.x > addButton.x).toBe(true)
      expect(next === 'ar' ? recentButton.x < indexButton.x : recentButton.x > indexButton.x).toBe(
        true,
      )
      for (const [index, selector] of fileSelectors.entries()) {
        const box = await page.locator(selector).boundingBox()
        expect(box, `${selector} is visible in ${next}`).not.toBeNull()
        if (next !== 'ar') {
          expect(box!.x).toBeCloseTo(originalFileLayout[index]!.x, 0)
          expect(box!.width).toBeCloseTo(originalFileLayout[index]!.width, 0)
        }
      }
      const filterButton = page.getByTestId('shell-files-filter')
      const filterBox = (await filterButton.boundingBox())!
      expect(next === 'ar' ? filterBox.x > addButton.x : filterBox.x < addButton.x).toBe(true)
      await filterButton.click()
      const flyout = page.locator('.nawa-file-filter-popup')
      const panel = (await page.locator('#shell-section-panel').boundingBox())!
      const popup = (await flyout.boundingBox())!
      expect(
        next === 'ar' ? popup.x + popup.width <= panel.x : popup.x >= panel.x + panel.width,
      ).toBe(true)
      await page.keyboard.press('Escape')
      await expect(filterButton).toBeFocused()
      if (next !== 'en') settingsPage = await openSettingsPage(launched, { section: 'general' })
      current = next
    }
  } finally {
    await closeAndSaveVideo(launched, 'ui-languages')
  }
})

test('Arabic navigation expands toward the left and resizes from the sidebar edge', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nawa-rtl-navigation-'))
  const folder = join(scratch, 'Workspace')
  const userDataDir = join(scratch, 'state')
  await mkdir(join(folder, 'Reports'), { recursive: true })
  await mkdir(userDataDir)
  await writeFile(join(folder, 'Reports', 'notes.md'), '# Notes')
  await writeFile(
    join(userDataDir, 'workspace-folders.json'),
    JSON.stringify({ version: 1, roots: [folder] }),
  )
  const launched = await launchShell({
    userDataDir,
    onboardingSeen: true,
    lang: 'ar',
    videoDir: 'rtl-navigation',
  })
  const { page } = launched
  try {
    await page.getByTestId('shell-destination-files').click()
    const nav = page.locator('#shell-section-panel')
    const reports = nav.getByRole('treeitem', { name: 'Reports', exact: true })
    await expect(reports).toHaveAttribute('aria-expanded', 'false')
    await reports.focus()
    await page.keyboard.press('ArrowLeft')
    await expect(reports).toHaveAttribute('aria-expanded', 'true')
    await expect(nav.getByRole('treeitem', { name: 'notes.md', exact: true })).toBeVisible()
    await page.keyboard.press('ArrowRight')
    await expect(reports).toHaveAttribute('aria-expanded', 'false')
    const before = (await nav.boundingBox())!.width
    const splitter = page.locator('.nawa-section-splitter')
    await splitter.focus()
    await page.keyboard.press('ArrowLeft')
    await expect.poll(async () => (await nav.boundingBox())!.width).toBeCloseTo(before + 10, 0)
    const handle = (await splitter.boundingBox())!
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 80)
    await page.mouse.down()
    await page.mouse.move(handle.x + handle.width / 2 - 35, handle.y + 80, { steps: 5 })
    await page.mouse.up()
    await expect.poll(async () => (await nav.boundingBox())!.width).toBeCloseTo(before + 45, 0)
    await page.screenshot({ path: screenshotPath('arabic-navigation') })
  } finally {
    await closeAndSaveVideo(launched, 'rtl-navigation')
  }
})

test('Arabic tabs reorder in their mirrored visual order', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nawa-rtl-tabs-'))
  const firstFile = join(scratch, 'first.md')
  const secondFile = join(scratch, 'second.md')
  await writeFile(firstFile, '# First')
  await writeFile(secondFile, '# Second')
  const launched = await launchShell({ onboardingSeen: true, lang: 'ar', videoDir: 'rtl-tabs' })
  const { page } = launched
  try {
    await page.evaluate((path) => window.aiOffice.openPath(path), firstFile)
    await page.evaluate((path) => window.aiOffice.openPath(path), secondFile)
    const fileTabs = page.locator('.tab-document')
    const names = () =>
      fileTabs.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
    await expect.poll(names).toEqual(['first.md', 'second.md'])
    const first = (await page.getByRole('tab', { name: 'first.md', exact: true }).boundingBox())!
    const second = (await page.getByRole('tab', { name: 'second.md', exact: true }).boundingBox())!
    await expect(page.locator('.tab-home')).toHaveCount(0)
    await expect(fileTabs.locator('.tab-title')).toHaveText(['first.md', 'second.md'])
    expect(first.x).toBeGreaterThan(second.x)
    await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2)
    await page.mouse.down()
    await page.mouse.move(second.x + second.width / 4, first.y + first.height / 2, { steps: 12 })
    await page.mouse.up()
    await expect.poll(names).toEqual(['second.md', 'first.md'])
    await expect(page.locator('.tab-home')).toHaveCount(0)
    await expect(fileTabs.locator('.tab-title')).toHaveText(['second.md', 'first.md'])
    await page.screenshot({ path: screenshotPath('arabic-tab-order') })
  } finally {
    await closeAndSaveVideo(launched, 'rtl-tabs')
  }
})
