/* global document, innerWidth, innerHeight, getComputedStyle */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createReviewServer } from './server.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const output = path.join(root, '.task/settings-panel-review')
await fs.mkdir(output, { recursive: true })
const server = await createReviewServer()
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const check = (name, ok) => {
  assert.ok(ok, name)
  console.log('PASS ' + name)
}
try {
  await page.goto(server.resolvedUrls.local[0] + '?workspace')
  await page.locator('.ex-file-list').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Settings', exact: true })
  await panel.waitFor()
  check(
    'Settings occupies the file editing panel',
    await panel.evaluate((node) => {
      const center = node.closest('.ex-center')
      const outer = center.getBoundingClientRect()
      const rect = node.getBoundingClientRect()
      return (
        Math.abs(rect.x - outer.x) < 1 &&
        Math.abs(rect.y - outer.y) < 1 &&
        Math.abs(rect.width - outer.width) < 1 &&
        Math.abs(rect.height - outer.height) < 1
      )
    }),
  )
  check(
    'Settings has no modal backdrop or workspace focus lock',
    await page.evaluate(
      () =>
        !document.querySelector('.set-overlay, .set-panel[aria-modal]') &&
        !document.querySelector('.ex-navigation').inert &&
        !document.querySelector('.ex-address-row').inert,
    ),
  )
  await page.locator('.set-nav-item.active').focus()
  await page.keyboard.press('Control+Shift+n')
  check(
    'Settings keyboard input does not trigger file commands',
    (await page.locator('.ex-dialog').count()) === 0,
  )
  await page.screenshot({ path: path.join(output, 'desktop-light.png') })

  await panel.getByRole('button', { name: 'Knowledge', exact: true }).click()
  await panel.getByRole('button', { name: 'Configure models in AI & Models', exact: true }).click()
  const address = panel.getByRole('textbox', { name: 'Server address', exact: true })
  await address.fill('http://127.0.0.1:8099/v1')
  await page.locator('.ex-quick-nav button').first().click()
  check(
    'File navigation remains usable while settings drafts are retained',
    !(await panel.isVisible()) && (await page.locator('.ex-file-list').isVisible()),
  )
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await panel.getByRole('button', { name: 'AI & Models', exact: true }).click()
  check(
    'Returning to Settings preserves the embedding draft',
    (await address.inputValue()) === 'http://127.0.0.1:8099/v1',
  )
  await panel.locator('.set-close').click()
  await panel.getByText('Discard unsaved settings?', { exact: true }).waitFor()
  await panel.getByRole('button', { name: 'Keep editing', exact: true }).click()
  check(
    'Closing still protects unsaved settings',
    (await address.inputValue()) === 'http://127.0.0.1:8099/v1',
  )
  await panel.locator('.set-close').click()
  await panel.getByRole('button', { name: 'Discard and close', exact: true }).click()
  await panel.waitFor({ state: 'detached' })
  check('Closing Settings returns to files', await page.locator('.ex-file-list').isVisible())

  await page.locator('.ex-file-row').filter({ hasText: 'Quarterly reports' }).dblclick()
  const composer = page.getByRole('textbox', { name: 'Message Nawa', exact: true })
  await composer.fill('Preserve this chat draft while configuring models')
  const chatOptions = page.getByRole('button', { name: 'More chat options', exact: true })
  await chatOptions.click()
  await page.locator('.nawa-workspace-settings').click()
  await panel.waitFor()
  check(
    'Chat settings opens the Knowledge section in the main panel',
    (await panel.locator('.set-nav-item.active').textContent()) === 'Knowledge',
  )
  await panel.locator('.set-close').click()
  await panel.waitFor({ state: 'detached' })
  await chatOptions.waitFor()
  check(
    'Closing restores the chat draft and keyboard focus',
    (await composer.inputValue()) === 'Preserve this chat draft while configuring models' &&
      (await chatOptions.evaluate((node) => node === document.activeElement)),
  )

  for (const { lang, theme, width } of [
    { lang: 'en', theme: 'light', width: 800 },
    { lang: 'ar', theme: 'dark', width: 1440 },
    { lang: 'ar', theme: 'dark', width: 800 },
  ]) {
    await page.setViewportSize({ width, height: 760 })
    await page.goto(server.resolvedUrls.local[0] + `?workspace&lang=${lang}&theme=${theme}`)
    await page.locator('.ex-file-list').waitFor()
    const drawerClose = page.locator('.nawa-workspace-control-panel.is-drawer .ai-panel-collapse')
    if (await drawerClose.isVisible()) await drawerClose.click()
    await page.locator('.ex-nav-footer button').last().click()
    await page.locator('.set-panel').waitFor()
    check(
      `${lang} ${width}px: Settings fits its panel`,
      await page.locator('.set-panel').evaluate((node) => {
        const rect = node.getBoundingClientRect()
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          node.scrollWidth <= node.clientWidth + 1 &&
          rect.left >= 0 &&
          rect.right <= innerWidth &&
          rect.top >= 0 &&
          rect.bottom <= innerHeight
        )
      }),
    )
    if (width === 800)
      check(
        `${lang}: compact Settings uses a horizontal section list`,
        await page
          .locator('.set-body')
          .evaluate((node) => getComputedStyle(node).flexDirection === 'column'),
      )
    await page.screenshot({ path: path.join(output, `${lang}-${theme}-${width}.png`) })
  }
  check('No renderer errors', errors.length === 0)
  console.log('Settings screenshots: ' + output)
} catch (error) {
  await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await server.close()
}
