/**
 * Production-renderer appearance regression: npm run build --workspace @nawa/shell,
 * then node tools/validation/appearance-renderer.cjs from the repo root.
 * Uses installed Electron + Playwright (no Chromium download or external network).
 * Optional NAWA_APPEARANCE_OUTPUT=/absolute/path saves PNG and JSON evidence there;
 * otherwise a fresh OS temporary directory is printed. Only IPC/data are mocked.
 * Pixel comparisons to None detect painted decoration, not merely mounted nodes.
 */
/* global document:readonly, window:readonly, requestAnimationFrame:readonly, getComputedStyle:readonly */
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const assert = require('node:assert/strict')
const { _electron } = require('playwright'),
  { PNG } = require('pngjs')
const renderer = path.resolve(__dirname, '../../apps/shell/out/renderer/index.html')
assert(fs.existsSync(renderer), 'Build the shell production renderer before running this check.')
const output =
  process.env.NAWA_APPEARANCE_OUTPUT || fs.mkdtempSync(path.join(os.tmpdir(), 'nawa-appearance-'))
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'nawa-appearance-profile-'))
fs.mkdirSync(output, { recursive: true })
const results = [],
  pageErrors = []
const pixelDiff = (on, off, box) => {
  let changedPixels = 0,
    maxChannelDelta = 0
  const right = Math.min(on.width, Math.ceil(box.x + box.width)),
    bottom = Math.min(on.height, Math.ceil(box.y + box.height))
  for (let y = Math.max(0, Math.floor(box.y)); y < bottom; y++) {
    for (let x = Math.max(0, Math.floor(box.x)); x < right; x++) {
      const i = (y * on.width + x) * 4
      const delta = Math.max(...[0, 1, 2].map((c) => Math.abs(on.data[i + c] - off.data[i + c])))
      if (delta >= 3) changedPixels++
      maxChannelDelta = Math.max(maxChannelDelta, delta)
    }
  }
  return { changedPixels, maxChannelDelta }
}

;(async () => {
  let app
  try {
    app = await _electron.launch({
      args: [
        '--no-sandbox',
        '--headless',
        '--disable-gpu',
        path.join(__dirname, 'appearance-renderer-electron.cjs'),
      ],
      env: { ...process.env, NAWA_APPEARANCE_PROFILE: profile },
    })
    const page = await app.firstWindow()
    page.setDefaultTimeout(15000)
    page.on('pageerror', (error) => pageErrors.push(error.stack))
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.locator('.nawa-chat-mode').waitFor()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const settle = () =>
      page.evaluate(async () => {
        // Theme color inheritance can start descendant transitions after a parent
        // finishes. Wait for the whole tree, not just the first animation batch.
        for (let pass = 0; pass < 60; pass++) {
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          )
          const pending = document
            .getAnimations()
            .filter(
              (a) =>
                a.playState !== 'finished' && a.effect?.getComputedTiming().iterations !== Infinity,
            )
          if (!pending.length) return
          await Promise.all(pending.map((a) => a.finished.catch(() => {})))
        }
        throw new Error('Renderer transitions did not settle')
      })
    const chatMode = () => page.locator('.nawa-workspace-panel:not([hidden]) .nawa-chat-mode')
    const emptyFolder = async () => {
      await page
        .locator('[role="treeitem"][data-path="/workspace/appearance-fixture/Empty"]')
        .click()
      await page.locator('.ex-empty h2').waitFor()
    }
    const filesFolder = async () => {
      await page
        .locator('[role="treeitem"][data-path="/workspace/appearance-fixture/Files"]')
        .click()
      await page.locator('.ex-file-row,.ex-tile').first().waitFor()
    }
    const scrollMetrics = () =>
      [...document.querySelectorAll('.ex-file-scroll,.ws-chat-scroll,.ex-home-screen')]
        .filter((node) => node.getBoundingClientRect().width > 0)
        .map((node) => ({
          class: node.className,
          scrollHeight: node.scrollHeight,
          clientHeight: node.clientHeight,
          scrollWidth: node.scrollWidth,
          clientWidth: node.clientWidth,
        }))
    const check = async (name, expected, absent = []) => {
      await settle()
      const prefs = await page.evaluate(() => window.patternProbe.appearance())
      const onBuffer = await page.screenshot()
      fs.writeFileSync(path.join(output, name + '.png'), onBuffer)
      const geometry = await page.evaluate(() => {
        const rects = [
          ...document.querySelectorAll(
            '.ex-file-row,.ex-tile,.ws-chat-msg,.ex-home-content,.ws-chat-empty h2,.ws-chat-empty p,.ai-composer',
          ),
        ]
          .map((node) => node.getBoundingClientRect())
          .filter((rect) => rect.width && rect.height)
        return [...document.querySelectorAll('[data-pattern-placement]')]
          .filter(
            (node) =>
              node.getBoundingClientRect().width > 0 &&
              getComputedStyle(node).display !== 'none' &&
              getComputedStyle(node).visibility !== 'hidden',
          )
          .map((node) => {
            const box = node.getBoundingClientRect()
            return {
              placement: node.dataset.patternPlacement,
              box: box.toJSON(),
              overlaps: rects
                .filter(
                  (rect) =>
                    Math.min(rect.right, box.right) > Math.max(rect.left, box.left) &&
                    Math.min(rect.bottom, box.bottom) > Math.max(rect.top, box.top),
                )
                .map((rect) => rect.toJSON()),
            }
          })
      })
      const onScroll = await page.evaluate(scrollMetrics)
      await page.evaluate(() => window.patternProbe.setAppearance({ pattern: 'none' }))
      await settle()
      assert.equal(
        await page.locator('[data-pattern-placement]').count(),
        0,
        name + ': None must remove decoration',
      )
      const off = PNG.sync.read(await page.screenshot()),
        offScroll = await page.evaluate(scrollMetrics)
      await page.evaluate((value) => window.patternProbe.setAppearance(value), prefs)
      await settle()
      const on = PNG.sync.read(onBuffer),
        diffs = geometry.map((item) => ({ ...item, ...pixelDiff(on, off, item.box) }))
      results.push({
        name,
        expected,
        diffs,
        scrollUnchanged: JSON.stringify(onScroll) === JSON.stringify(offScroll),
        scrolls: onScroll,
      })
      // The previous defaults peaked at 8–15 and were almost imperceptible.
      // Require enough contrast to reject that regression, including compact UI.
      for (const placement of expected)
        assert(
          diffs.some(
            (item) =>
              item.placement === placement &&
              item.changedPixels >= 20 &&
              item.maxChannelDelta >= 18,
          ),
          name + ': insufficient painted contrast for ' + placement + ' pattern',
        )
      for (const placement of absent)
        assert(
          !diffs.some((item) => item.placement === placement),
          name + ': unexpected ' + placement + ' pattern',
        )
      assert.deepEqual(onScroll, offScroll, name + ': patterns must not add scrolling')
      assert(
        diffs.every((item) => !item.overlaps.length),
        name + ': pattern overlaps content or controls',
      )
      assert.deepEqual(pageErrors, [], name + ': renderer errors')
      console.log('PASS ' + name)
    }

    await emptyFolder()
    await check('workspace-empty-light-1366x768', ['chat', 'directory'])
    await chatMode().selectOption('agent')
    await page.locator('.pi-chat .ws-chat-empty').waitFor()
    await check('agent-empty-light-1366x768', ['chat', 'directory'])
    await page.evaluate(() => window.patternProbe.setTheme('dark'))
    await check('agent-empty-dark-1366x768', ['chat', 'directory'])
    await filesFolder()
    await check('agent-short-folder-dark-1366x768', ['chat', 'directory'])
    await page.setViewportSize({ width: 1280, height: 720 })
    await check('agent-short-folder-dark-1280x720', ['chat', 'directory'])
    await page.getByRole('button', { name: 'Large icons', exact: true }).click()
    await page.locator('.ex-tile').first().waitFor()
    await check('agent-tiles-dark-1280x720', ['chat', 'directory'])
    await page.getByRole('button', { name: 'Details', exact: true }).click()
    await page.evaluate(() => window.patternProbe.setFileCount(100))
    await page.waitForFunction(() => {
      const node = document.querySelector('.ex-file-scroll')
      return node && node.scrollHeight > node.clientHeight * 2
    })
    await check('agent-dense-folder-dark-1280x720', ['chat'], ['directory'])
    await page.evaluate(() => window.patternProbe.setFileCount(2))
    await page.waitForFunction(
      () =>
        document.querySelector('.ex-file-scroll')?.scrollHeight ===
        document.querySelector('.ex-file-scroll')?.clientHeight,
    )
    await emptyFolder()
    await page.setViewportSize({ width: 960, height: 560 })
    await page.locator('.ex-assistant-toggle').click()
    await page.locator('.nawa-workspace-control-panel.is-drawer:not([hidden])').waitFor()
    await check('agent-drawer-dark-960x560', ['chat'])
    await page.setViewportSize({ width: 540, height: 480 })
    await check('agent-drawer-dark-540x480', ['chat'])
    await page.evaluate(() => window.patternProbe.setFont('xlarge'))
    await page.waitForFunction(() => document.documentElement.dataset.aiFontSize === 'xlarge')
    await check('agent-drawer-xlarge-font-dark-540x480', ['chat'])
    await page.evaluate(() => window.patternProbe.setFont('default'))
    await page.locator('.nawa-panel-backdrop').click({ position: { x: 10, y: 200 } })
    await check('empty-directory-dark-540x480', ['directory'])

    await page.setViewportSize({ width: 1366, height: 768 })
    await page.getByTestId('shell-destination-home').click()
    await page.getByTestId('shell-home').waitFor()
    await check('home-dark-1366x768', ['directory'])
    await page.evaluate(() => window.patternProbe.setTheme('light'))
    await check('home-light-1366x768', ['directory'])
    await page.evaluate(() => window.patternProbe.openPreview())
    await page.locator('.preview-assistant .ws-chat-empty').waitFor()
    await check('preview-empty-light-1366x768', ['chat'])

    for (const count of [2, 100]) {
      await page.evaluate(
        (value) => localStorage.setItem('appearance.test.messages', String(value)),
        count,
      )
      await page.reload()
      await page.locator('.nawa-workspace-panel:not([hidden]) .ws-chat-msg').first().waitFor()
      const size = count === 2 ? 'short' : 'dense',
        expected = count === 2 ? ['chat', 'directory'] : ['directory']
      await check(
        'workspace-' + size + '-transcript-light-1366x768',
        expected,
        count === 100 ? ['chat'] : [],
      )
      await chatMode().selectOption('agent')
      await page.locator('.pi-chat .ws-chat-msg').first().waitFor()
      await check(
        'agent-' + size + '-transcript-light-1366x768',
        expected,
        count === 100 ? ['chat'] : [],
      )
      await page.evaluate(() => window.patternProbe.openPreview())
      await page.locator('.preview-assistant .ws-chat-msg').first().waitFor()
      await check(
        'preview-' + size + '-transcript-light-1366x768',
        count === 2 ? ['chat'] : [],
        count === 100 ? ['chat'] : [],
      )
    }
    console.log(`Verified ${results.length} production-renderer scenarios. Evidence: ${output}`)
  } catch (error) {
    results.push({ error: error.stack, pageErrors })
    throw error
  } finally {
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(results, null, 2))
    await app?.close()
    fs.rmSync(profile, { recursive: true, force: true })
  }
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
