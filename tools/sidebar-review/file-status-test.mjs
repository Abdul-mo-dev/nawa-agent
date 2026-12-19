/* Real components with synthetic desktop bridges; no provider calls. */
import { createReviewServer } from './server.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const output = path.join(root, '.task/file-status-review')
await fs.mkdir(output, { recursive: true })
const server = await createReviewServer()
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
})
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(30000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const check = (label, condition) => {
  assert.ok(condition, label)
  console.log('PASS ' + label)
}
try {
  await page.goto(server.resolvedUrls.local[0] + 'tools/sidebar-review/?file-status', {
    timeout: 90000,
    waitUntil: 'domcontentloaded',
  })
  await page.getByRole('textbox', { name: 'Message Nawa' }).waitFor()
  await page.getByRole('img', { name: 'Search: Indexed for search', exact: true }).waitFor()
  check(
    'Chat has no duplicate selected-file list',
    (await page.locator('.ws-chat-scope, .nawa-selection-items').count()) === 0,
  )
  check(
    'Settings and preparation controls are hidden by default',
    (await page.getByRole('tab').count()) === 0 &&
      (await page.getByRole('button', { name: 'Prepare & export', exact: true }).count()) === 0,
  )
  assert.deepEqual(
    await page
      .locator('.ex-file-row .ex-column-indexed [data-state]')
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.state)),
    ['ready', 'waiting', 'busy', 'failed', 'attention', 'attention', 'waiting'],
  )
  assert.deepEqual(
    await page
      .locator('.ex-file-row .ex-column-data [data-state]')
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.state)),
    ['ready', 'busy', 'failed', 'waiting'],
  )
  console.log('PASS search and analysis states appear in the file table')
  check(
    'Search and analysis use distinct library and table glyphs',
    (await page
      .locator('.ex-column-indexed [data-state="ready"] svg[data-icon="library"]')
      .count()) === 1 &&
      (await page
        .locator('.ex-column-data [data-state="ready"] svg[data-icon="table"]')
        .count()) === 1 &&
      (await page
        .locator('.ex-column-indexed [data-state="ready"] svg[data-icon="check"]')
        .count()) === 0,
  )
  check(
    'Ready indicators use the shared sidebar icons at 14px',
    await page
      .locator('.ex-file-row [data-state="ready"] > svg')
      .evaluateAll((icons) =>
        icons.every(
          (icon) => icon.classList.contains('ex-icon') && icon.getBoundingClientRect().width === 14,
        ),
      ),
  )
  await page.getByRole('img', { name: 'Search: Indexing…', exact: true }).hover()
  await page.getByRole('tooltip').waitFor()
  check(
    'Hover shows measured embedding progress',
    (await page.getByRole('tooltip').innerText()).includes('4 of 10 passages embedded · 40%'),
  )
  check(
    'Embedding icon spins around the center of its track',
    await page
      .locator('.ex-column-indexed .nawa-file-status.is-busy .nawa-file-status-spinner')
      .evaluate((node) => {
        const [animation] = node.getAnimations()
        if (animation?.animationName !== 'nawa-file-status-spin') return false
        const track = node.ownerSVGElement.getBoundingClientRect()
        animation.pause()
        try {
          return [0, 250, 500, 750].every((time) => {
            animation.currentTime = time
            const arc = node.getBoundingClientRect()
            return (
              Math.abs(arc.left + arc.width / 2 - (track.left + track.width / 2)) < 1 &&
              Math.abs(arc.top + arc.height / 2 - (track.top + track.height / 2)) < 1
            )
          })
        } finally {
          animation.play()
        }
      }),
  )
  await page.screenshot({ path: path.join(output, 'files-and-chat.png') })
  await page.mouse.move(10, 10)
  await page.getByRole('img', { name: 'Analysis: Preparing data…', exact: true }).focus()
  check(
    'Keyboard focus shows analysis progress',
    (await page.getByRole('tooltip').innerText()).includes('42 rows processed'),
  )
  await page.getByRole('textbox', { name: 'Message Nawa' }).focus()
  await page.getByRole('button', { name: 'Chat context', exact: true }).click()
  await page.getByRole('region', { name: 'Chat context', exact: true }).waitFor()
  check(
    'Export remains available in the context menu',
    await page.getByRole('button', { name: 'Prepare & export', exact: true }).isVisible(),
  )
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'More chat options', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Conversation details', exact: true }).click()
  check(
    'Export and file checks remain available on demand',
    await page.getByRole('button', { name: 'Check again', exact: true }).isVisible(),
  )
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'More chat options', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Knowledge settings', exact: true }).click()
  await page.locator('.set-dialog').getByRole('tab', { name: 'AI & Models', exact: true }).click()
  await page.locator('.set-nav-item.active').filter({ hasText: 'AI & Models' }).waitFor()
  check('Model settings remain reachable', await page.locator('.set-dialog .set-pane').isVisible())
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '300px', exact: true }).click()
  check(
    'Chat fits a 300px panel',
    await page
      .locator('.nawa-workspace-control-panel')
      .evaluate((node) => node.scrollWidth <= node.clientWidth + 2),
  )
  await page.setViewportSize({ width: 1150, height: 800 })
  await page.getByRole('img', { name: 'Search: Indexing…', exact: true }).hover()
  const tooltipBounds = await page.getByRole('tooltip').boundingBox()
  check(
    'Tooltip stays in the viewport',
    tooltipBounds.x >= 0 && tooltipBounds.x + tooltipBounds.width <= 1150,
  )
  await page.screenshot({ path: path.join(output, 'narrow-files-and-chat.png') })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Arabic dark', exact: true }).click()
  await page.mouse.move(10, 10)
  await page.screenshot({ path: path.join(output, 'arabic-dark.png') })
  check('No browser runtime errors', errors.length === 0)
} finally {
  await browser.close()
  await server.close()
}
