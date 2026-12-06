/* global document */
/* Render the real Explorer and chat with synthetic desktop bridges. */
import { createReviewServer } from './server.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const output = path.join(root, '.task/workspace-layout-review')
await fs.mkdir(output, { recursive: true })
const server = await createReviewServer()
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(20000)
const errors = []
page.on('pageerror', (error) => {
  errors.push(error.message)
  console.error(error.message)
})
page.on('console', (message) => {
  if (message.type() === 'error') console.error(message.text())
})
const check = (name, ok) => {
  assert.ok(ok, name)
  console.log('PASS ' + name)
}
const shot = (name) => page.screenshot({ path: path.join(output, name + '.png') })
const metrics = []
const measure = async (name) => {
  metrics.push(
    await page.evaluate((name) => {
      const bounds = (selector) => {
        const node = document.querySelector(selector)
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
        name,
        address: bounds('.ex-address-row'),
        navigation: bounds('.ex-navigation'),
        quickAccess: bounds('.ex-quick-nav'),
        tree: bounds('.ex-tree-scroll'),
        footer: bounds('.ex-nav-footer'),
        heading: bounds('.ex-content-heading'),
        files: bounds('.ex-file-list'),
        chat: bounds('.nawa-workspace-control-panel'),
        header: bounds('.nawa-workspace-chat-header'),
        composer: bounds('.ai-input-box'),
        transcript: bounds('.ws-chat-scroll'),
      }
    }, name),
  )
}
const checkChat = async () => {
  check(
    'Chat actions fit one header row',
    await page.locator('.nawa-workspace-chat-header').evaluate((node) => {
      const outer = node.getBoundingClientRect()
      return (
        outer.height <= 48 &&
        [...node.querySelectorAll('button')]
          .filter((button) => button.getClientRects().length)
          .every((button) => {
            const rect = button.getBoundingClientRect()
            return (
              rect.left >= outer.left &&
              rect.right <= outer.right &&
              rect.top >= outer.top &&
              rect.bottom <= outer.bottom
            )
          })
      )
    }),
  )
  check(
    'History is beside folder navigation, while New chat remains in the chat header',
    await page
      .locator('.nawa-workspace-chat-header')
      .evaluate(
        (node) =>
          !node.querySelector('.nawa-chat-history, .nawa-chat-mode') &&
          !!document.querySelector('.ex-quick-nav .nawa-chat-history') &&
          !!node.querySelector('.nawa-chat-new') &&
          !node.querySelector('.nawa-chat-brand, .nawa-icon'),
      ),
  )
  check(
    'Composer controls fit within the capsule',
    await page.locator('.ai-input-box').evaluate((node) => {
      const box = node.getBoundingClientRect()
      return [...node.querySelectorAll('textarea, button, select')].every((control) => {
        const rect = control.getBoundingClientRect()
        return (
          rect.left >= box.left &&
          rect.right <= box.right &&
          rect.top >= box.top &&
          rect.bottom <= box.bottom
        )
      })
    }),
  )
}
try {
  console.log('Rendering full workspace')
  await page.goto(server.resolvedUrls.local[0] + 'tools/sidebar-review/?workspace', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  })
  await page.getByRole('grid', { name: 'Files', exact: true }).waitFor()
  const navigation = page.locator('.ex-quick-nav')
  check(
    'Workspace folders and history are adjacent in the folder sidebar',
    await navigation.evaluate((node) => {
      const buttons = [...node.querySelectorAll('[data-testid^="shell-destination-"]')]
      const folders = node.querySelector('[data-testid="shell-destination-files"]')
      const history = node.querySelector('.nawa-chat-history')
      return (
        buttons.length === 3 &&
        buttons.every(
          (button) =>
            button.getAttribute('aria-label') && button.title && button.textContent.trim(),
        ) &&
        !node.querySelector('[data-testid="shell-destination-agent"]') &&
        folders &&
        history &&
        history.getBoundingClientRect().top >= folders.getBoundingClientRect().bottom &&
        node === node.parentElement.firstElementChild
      )
    }),
  )
  await page.locator('.ex-file-row').filter({ hasText: 'Quarterly reports' }).dblclick()
  await page.getByRole('textbox', { name: 'Message Nawa', exact: true }).waitFor()
  check(
    'Default chat dock is wider',
    Math.round((await page.locator('.nawa-workspace-control-panel').boundingBox()).width) === 440,
  )
  await checkChat()
  await page.getByRole('button', { name: 'Conversation history', exact: true }).click()
  await page.getByRole('dialog', { name: 'Conversation history', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  check(
    'History returns focus to its icon',
    await page
      .getByRole('button', { name: 'Conversation history', exact: true })
      .evaluate((node) => node === document.activeElement),
  )
  await page.getByRole('button', { name: 'More chat options', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Knowledge settings', exact: true }).click()
  await page.locator('.set-dialog .set-nav-item.active').filter({ hasText: 'Knowledge' }).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.set-dialog').waitFor({ state: 'hidden' })
  await page.waitForFunction(() =>
    document.activeElement?.classList.contains('nawa-chat-options-button'),
  )
  check(
    'Settings restores focus to chat options',
    await page
      .getByRole('button', { name: 'More chat options', exact: true })
      .evaluate((node) => node === document.activeElement),
  )
  const composer = page.getByRole('textbox', { name: 'Message Nawa', exact: true })
  await composer.fill('Retained review draft')
  await page.keyboard.press('Control+e')
  await page.keyboard.press('Control+Shift+n')
  check(
    'Explorer shortcuts leave chat typing alone',
    (await composer.evaluate(
      (node) => node === document.activeElement && node.value === 'Retained review draft',
    )) && (await page.locator('.ex-dialog').count()) === 0,
  )
  await page.getByRole('combobox', { name: 'Chat model', exact: true }).selectOption('one')
  check(
    'Compact model picker retains model selection',
    (await page.getByRole('combobox', { name: 'Chat model', exact: true }).inputValue()) === 'one',
  )
  check(
    'Model selection sits above the composer on the right',
    await page.locator('.nawa-workspace-panel:not([hidden]) .ws-chat-composer').evaluate((node) => {
      const model = node.querySelector('.nawa-composer-model').getBoundingClientRect()
      const input = node.querySelector('.ai-input-box').getBoundingClientRect()
      return (
        model.bottom <= input.top + 1 &&
        model.right <= input.right + 1 &&
        model.right >= input.right - 2
      )
    }),
  )
  await composer.fill('A multiline draft\nkeeps the next line.\nAnd another line.')
  await page.waitForFunction(
    () => document.querySelector('.ai-input-box textarea').clientHeight >= 72,
  )
  check('Multiline draft grows inside the capsule', (await composer.inputValue()).includes('\n'))
  await page.getByRole('button', { name: 'Chat context', exact: true }).click()
  const context = page.getByRole('menu', { name: 'Chat context', exact: true })
  await context.waitFor()
  await context.getByRole('menuitem', { name: 'Choose files in workspace', exact: true }).click()
  await context.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.classList.contains('ex-file-list'))
  check(
    'Composer add control returns to file selection without losing the draft',
    (await composer.inputValue()).startsWith('A multiline draft'),
  )
  await page.screenshot({ path: path.join(output, 'composer-multiline.png') })
  await composer.fill('')
  await measure('desktop-1440')
  await shot('desktop-light')
  await page.getByRole('button', { name: 'Sort', exact: true }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Sort: Size', exact: true }).click()
  check(
    'Sort control changes file ordering',
    (await page.locator('.ex-column-size[role=columnheader]').getAttribute('aria-sort')) ===
      'ascending',
  )
  await page.keyboard.press('Control+e')
  check(
    'Ctrl+E focuses file search',
    await page
      .getByRole('searchbox', { name: 'Search this folder', exact: true })
      .evaluate((node) => node === document.activeElement),
  )
  await page.keyboard.type('revenue')
  check('Search filters file names', (await page.locator('.ex-file-row').count()) === 1)
  await page.keyboard.press('Escape')
  check(
    'Escape clears search and returns focus to files',
    await page.locator('.ex-file-list').evaluate((node) => node === document.activeElement),
  )
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+a')
  check(
    'Repeated Ctrl+A keeps all files selected',
    (await page.locator('.ex-file-row[aria-selected=true]').count()) === 8,
  )
  await page.getByRole('checkbox', { name: 'Select all visible results', exact: true }).click()
  check(
    'Header checkbox can clear the selection',
    (await page.locator('.ex-file-row[aria-selected=true]').count()) === 0,
  )
  await page.keyboard.press('Control+Shift+n')
  await page.getByRole('dialog', { name: 'Create folder', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.keyboard.press('Alt+d')
  await page.getByRole('textbox', { name: 'Folder address', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.ex-file-row').filter({ hasText: 'Archive' }).dblclick()
  await page.keyboard.press('Alt+ArrowUp')
  check(
    'Alt+Up returns to the parent folder',
    (await page.locator('.ex-content-heading h1').innerText()) === 'Quarterly reports',
  )
  const splitter = page.getByRole('separator', { name: 'Nawa assistant', exact: true })
  await splitter.focus()
  await page.keyboard.press('Home')
  await checkChat()
  await measure('chat-300')
  await shot('chat-300')
  await page.getByRole('button', { name: 'More chat options', exact: true }).click()
  await page.locator('.ai-panel-side-button').click()
  await page.locator('html[data-ai-panel-side=right]').waitFor()
  check(
    'Chat can dock to the right of the file pane',
    (await page.locator('.nawa-workspace-control-panel').boundingBox()).x >
      (await page.locator('.ex-center').boundingBox()).x,
  )
  await shot('right-dock')
  await page.getByRole('button', { name: 'More chat options', exact: true }).click()
  await page.locator('.ai-panel-side-button').click()
  await page.locator('html[data-ai-panel-side=left]').waitFor()
  await splitter.focus()
  await page.keyboard.press('End')
  check(
    'File table fits beside a widened chat dock',
    await page
      .locator('.ex-file-list')
      .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  )
  check(
    'Filename column retains usable width',
    (await page.locator('.ex-column-name').boundingBox()).width >= 80,
  )
  await shot('wide-chat')
  await page.getByRole('button', { name: 'Expand panel', exact: true }).click()
  await page.getByRole('dialog', { name: 'Chat', exact: true }).waitFor()
  check(
    'Expanded chat keeps actions reachable',
    await page.getByRole('button', { name: 'More chat options', exact: true }).isVisible(),
  )
  await page.getByRole('button', { name: 'Dock panel', exact: true }).click()
  await page.setViewportSize({ width: 900, height: 700 })
  if (!(await page.locator('.nawa-workspace-control-panel').isVisible()))
    await page.locator('.ex-file-controls .ex-assistant-toggle').click()
  await page.getByRole('dialog', { name: 'Chat', exact: true }).waitFor()
  await checkChat()
  await shot('drawer')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 640, height: 700 })
  check(
    'Empty search folds into a top-bar icon',
    !(await page.locator('.ex-search').isVisible()) &&
      (await page.locator('.ex-search-toggle').isVisible()),
  )
  await page.locator('.ex-search-toggle').click()
  await page.keyboard.type('notes')
  check('Compact search expands and filters', (await page.locator('.ex-file-row').count()) === 1)
  await page.keyboard.press('Escape')
  await shot('compact-window')
  await page.setViewportSize({ width: 390, height: 700 })
  await page.locator('.ex-quick-nav.is-collapsed').waitFor()
  check(
    'Quick access stays reachable with navigation collapsed',
    await page.locator('.ex-quick-nav.is-collapsed').isVisible(),
  )
  check(
    'Narrow chrome fits the window',
    await page.locator('.explorer').evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  )
  await shot('narrow-window')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => {
    const key = 'nawa.explorer.preferences.v1'
    const preferences = JSON.parse(localStorage.getItem(key))
    localStorage.setItem(key, JSON.stringify({ ...preferences, inspectorWidth: 440, pane: 'ai' }))
  })
  await page.goto(
    server.resolvedUrls.local[0] + 'tools/sidebar-review/?workspace&lang=ar&theme=dark',
    { waitUntil: 'domcontentloaded' },
  )
  await page.locator('.ex-file-list').waitFor()
  if (!(await page.locator('.nawa-workspace-control-panel').isVisible()))
    await page.locator('.ex-assistant-toggle').click()
  await page.getByRole('textbox', { name: 'رسالة إلى ناوا', exact: true }).waitFor()
  await checkChat()
  await shot('arabic-dark')
  check('No renderer errors', errors.length === 0)
  await fs.writeFile(path.join(output, 'metrics.json'), JSON.stringify(metrics, null, 2))
  console.log('Screenshots and measurements: ' + output)
} catch (error) {
  await shot('failure').catch(() => {})
  throw error
} finally {
  await browser.close()
  await server.close()
}
