/* Current native-analysis activity and composer interaction; synthetic desktop bridges only. */
import { createReviewServer } from './server.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const output = path.join(root, '.task/directory-chat-review')
await fs.mkdir(output, { recursive: true })
const server = await createReviewServer()
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(15000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const check = (name, value) => {
  assert.ok(value, name)
  console.log('PASS ' + name)
}
try {
  await page.goto(server.resolvedUrls.local[0] + 'tools/sidebar-review/?activity', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  })
  const input = page.getByRole('textbox', { name: 'Message Nawa', exact: true })
  const send = page.getByRole('button', { name: 'Send', exact: true })
  await input.waitFor()
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  await page.evaluate(() => {
    const folder = 'C:\\Review workspace\\Quarterly reports'
    window.sidebarFixture.state.scenario = 'employee-count'
    window.sidebarFixture.state.holdFirstModel = true
    window.sidebarFixture.select([folder + '\\employee-data.xlsx'], [])
  })
  await input.fill('Count selected employees.')
  await send.click()
  await page.getByRole('button', { name: 'Stop', exact: true }).waitFor()
  await page.locator('.directory-thinking').waitFor()
  check(
    'Pending model shows thinking without an empty answer',
    (await page.locator('.ws-chat-assistant').count()) === 0,
  )
  check(
    'Conversation switching stays disabled during a request',
    await page
      .getByRole('combobox', { name: 'Directory conversation history', exact: true })
      .isDisabled(),
  )
  await input.fill('A queued follow-up')
  await input.press('Enter')
  await page.locator('.ai-queue-strip').waitFor()
  await page.locator('.ai-queue-toggle').click()
  check(
    'Enter queues the editable draft during a request',
    (await page.locator('.ai-queue-item').count()) === 1 && (await input.inputValue()) === '',
  )
  await page
    .locator('.nawa-workspace-control-panel')
    .screenshot({ path: path.join(output, 'chat-queued.png') })
  await page.locator('.ai-queue-clear').click()
  await page.locator('.ai-queue-strip').waitFor({ state: 'hidden' })
  await input.press('Escape')
  await send.waitFor()
  await page.evaluate(() => {
    window.sidebarFixture.state.holdFirstModel = false
    window.sidebarFixture.releaseModel()
  })
  check(
    'Escape stops the request and restores conversation controls',
    await page
      .getByRole('combobox', { name: 'Directory conversation history', exact: true })
      .isEnabled(),
  )

  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  await input.fill('How many employee records are in employee-data.xlsx?')
  await send.click()
  await page.locator('.ws-chat-assistant').filter({ hasText: '500 included records' }).waitFor()
  await send.waitFor()
  const activity = page.locator('.directory-activity').last()
  const toggle = activity.locator('.directory-activity-toggle')
  check(
    'Completed activity is collapsed and separate from the answer',
    (await toggle.getAttribute('aria-expanded')) === 'false' &&
      (await activity.evaluate((node) => !node.closest('.ws-chat-msg'))),
  )
  check(
    'Technical diagnostics stay hidden by default',
    (await page.locator('.directory-activity pre:visible').count()) === 0,
  )
  await toggle.click()
  check(
    'Current native query is retained in the activity details',
    (await activity.innerText()).includes('query_data'),
  )
  check(
    'Requests keep saved credentials out of renderer payloads',
    await page.evaluate(() =>
      window.sidebarFixture.state.requests.every(
        (request) => !JSON.stringify(request.settings).includes('fixture-key'),
      ),
    ),
  )
  await page.getByRole('button', { name: '300px', exact: true }).click()
  check(
    'Activity and composer fit a 300px dock',
    await page
      .locator('.nawa-workspace-control-panel')
      .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  )
  await page
    .locator('.nawa-workspace-control-panel')
    .screenshot({ path: path.join(output, 'chat-completed.png') })
  check('No renderer errors', errors.length === 0)
} catch (error) {
  await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await server.close()
}
