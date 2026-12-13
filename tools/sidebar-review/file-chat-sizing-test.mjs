/* Reproduce embedded native dock geometry with each editor's actual stylesheet
   and shared production controls. Also exercise the real shell FilePreview.
   This is a browser layout regression, not a full Electron editor run. */
/* global window, document, innerWidth, requestAnimationFrame */
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createReviewServer } from './server.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const output = path.join(root, '.task/file-chat-sizing')
await fs.mkdir(output, { recursive: true })
const cases = (values, selected) => {
  if (!selected) return values
  assert.ok(values.includes(selected), `Unsupported review case: ${selected}`)
  return [selected]
}
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
})
const report = {
  scope:
    'Six native editor styles with shared production chat/resizer, real Markdown auxiliary panes, and real shell FilePreview/PreviewAssistant',
  limitations: ['Full Electron editor applications and document engines are not launched.'],
  results: [],
}

const near = (actual, expected, label) =>
  assert.ok(Math.abs(actual - expected) <= 1, `${label}: expected ${expected}, got ${actual}`)

try {
  for (const app of cases(
    ['docs', 'sheets', 'slides', 'pdf', 'markdown', 'html', 'preview'],
    process.env.NAWA_FILE_CHAT_APP,
  )) {
    const server = await createReviewServer(0, {
      plugins: [
        {
          name: 'file-chat-sizing',
          setup(build) {
            build.initialOptions.loader['.ttf'] = 'dataurl'
            build.initialOptions.define.FILE_CHAT_REVIEW_APP = JSON.stringify(app)
            build.onLoad({ filter: /tools[\\/]sidebar-review[\\/]fixture\.tsx$/ }, async () => ({
              contents: await fs.readFile(
                path.join(root, 'tools/sidebar-review/file-chat-sizing-fixture.tsx'),
                'utf8',
              ),
              loader: 'tsx',
              resolveDir: path.join(root, 'tools/sidebar-review'),
            }))
            build.onResolve({ filter: /file-chat-sizing-app\.css$/ }, () =>
              app === 'preview'
                ? { path: 'preview', namespace: 'file-chat-sizing-style' }
                : { path: path.join(root, `apps/${app}/src/renderer/styles.css`) },
            )
            build.onLoad({ filter: /.*/, namespace: 'file-chat-sizing-style' }, () => ({
              contents: '',
              loader: 'css',
            }))
          },
        },
      ],
    })
    try {
      for (const dir of cases(['ltr', 'rtl'], process.env.NAWA_FILE_CHAT_DIR))
        for (const side of ['left', 'right']) {
          const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
          const errors = []
          page.on('pageerror', (error) => errors.push(error.message))
          const result = { app, dir, side, steps: [] }
          report.results.push(result)
          try {
            await page.goto(`${server.resolvedUrls.local[0]}?dir=${dir}&side=${side}`)
            await page.locator('.ai-panel-resizer').waitFor()
            await page.evaluate(() => {
              window.fileChatReview.measure = () => {
                const row = document.querySelector(
                  '.app-main, .sheet-body, .file-preview-workspace',
                )
                const dock = document.querySelector('.ai-dock, .sheet-body > .copilot')
                const content = document.querySelector('[data-file-content], .file-preview-content')
                const rect = (element) => {
                  const { left, right, width } = element.getBoundingClientRect()
                  return { left, right, width }
                }
                const host = rect(row),
                  panel = rect(dock),
                  file = rect(content)
                const auxiliaries = [...row.children]
                  .filter((node) => node.matches('.md-outline, .md-backlinks'))
                  .map(rect)
                return {
                  viewport: innerWidth,
                  host,
                  panel,
                  panelHidden: dock.hidden,
                  document: file,
                  auxiliaries,
                  overlap: Math.max(
                    0,
                    Math.min(panel.right, file.right) - Math.max(panel.left, file.left),
                  ),
                  preferred: Number(localStorage.getItem(window.fileChatReview.storageKey)),
                  announced: Number(
                    dock.querySelector('.ai-panel-resizer').getAttribute('aria-valuenow'),
                  ),
                }
              }
              window.fileChatReview.frameViolations = []
              window.fileChatReview.frameCount = 0
              const check = () => {
                const geometry = window.fileChatReview.measure()
                const { host, panel, document, auxiliaries } = geometry
                const problems = []
                if (document.width + 1 < Math.min(240, host.width))
                  problems.push('document reserve')
                if (geometry.overlap > 1) problems.push('chat/document overlap')
                // Hidden elements have a zero rectangle at the viewport origin,
                // which can be outside a right-aligned host.
                for (const bounds of [panel, document, ...auxiliaries]) {
                  if (bounds === panel && geometry.panelHidden) continue
                  if (
                    bounds.width < 0 ||
                    bounds.left < host.left - 1 ||
                    bounds.right > host.right + 1
                  )
                    problems.push('outside container')
                }
                if (host.left < -1 || host.right > innerWidth + 1) problems.push('outside viewport')
                if (problems.length && window.fileChatReview.frameViolations.length < 5)
                  window.fileChatReview.frameViolations.push({ problems, geometry })
                window.fileChatReview.frameCount++
                requestAnimationFrame(check)
              }
              requestAnimationFrame(check)
            })
            const measure = async (label) => {
              await page.waitForTimeout(240)
              const geometry = await page.evaluate(() => window.fileChatReview.measure())
              result.steps.push({ label, ...geometry })
              near(geometry.overlap, 0, `${app} ${label} overlap`)
              assert.ok(
                geometry.document.width >= Math.min(240, geometry.host.width) - 1,
                `${app} ${label}: document reserve`,
              )
              near(
                geometry.panel.width,
                geometry.announced,
                `${app} ${label}: announced width matches the dock`,
              )
              if (geometry.panel.width >= 180) {
                const controls = await page.locator('.nawa-chat-panel').evaluate((panel) => {
                  const bounds = panel.getBoundingClientRect()
                  const model = panel
                    .querySelector('.nawa-composer-toolbar-trailing select')
                    ?.getBoundingClientRect()
                  return {
                    title: panel.querySelector('.nawa-chat-title')?.textContent,
                    modelFits:
                      !!model && model.left >= bounds.left - 1 && model.right <= bounds.right + 1,
                    actionsFit: [...panel.querySelectorAll('.nawa-chat-header button')].every(
                      (button) => {
                        if (!button.getClientRects().length) return true
                        const rect = button.getBoundingClientRect()
                        return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1
                      },
                    ),
                  }
                })
                assert.equal(
                  controls.title,
                  dir === 'rtl' ? 'محادثة الملف' : 'File chat',
                  `${app}: named file chat`,
                )
                assert.ok(controls.modelFits, `${app} ${label}: model remains visible`)
                assert.ok(controls.actionsFit, `${app} ${label}: header controls fit`)
              }
              return geometry
            }
            const resizeHost = async (width) =>
              page.evaluate((value) => window.fileChatReview.resizeHost(value), width)
            // The real preview folds chat on entry to compact mode. Check the
            // reclaimed space, then reopen it to exercise the 200px dock as well.
            const reopenCompactPreview = async () => {
              if (app !== 'preview') return
              const show = page.locator('.file-preview-show-chat')
              await show.waitFor()
              const folded = await page.evaluate(() => window.fileChatReview.measure())
              near(folded.panel.width, 0, 'Preview chat folds in compact mode')
              near(folded.document.width, folded.host.width, 'Compact preview fills the host')
              await show.click()
            }
            let geometry = await measure('initial saved width')
            near(geometry.panel.width, 700, `${app} restored preference`)
            const physicalRight = (side === 'right') !== (dir === 'rtl')
            assert.equal(
              geometry.panel.left > geometry.document.left,
              physicalRight,
              `${app}: physical dock side`,
            )
            await resizeHost(440)
            await reopenCompactPreview()
            geometry = await measure('container 440 without a window resize')
            near(geometry.panel.width, 200, `${app}: chat can be narrower than 280`)
            near(geometry.preferred, 700, `${app}: transient width is not saved`)
            await resizeHost(0)
            geometry = await measure('hidden zero-width container')
            near(geometry.announced, 0, `${app}: nonnegative hidden width`)
            await resizeHost(1100)
            geometry = await measure('container restored to 1100')
            near(geometry.panel.width, 700, `${app}: saved width restored after hidden container`)
            await resizeHost(null)
            await page.setViewportSize({ width: 440, height: 800 })
            await reopenCompactPreview()
            geometry = await measure('window restored to 440')
            near(geometry.panel.width, 200, `${app}: narrow window`)
            await page.setViewportSize({ width: 1200, height: 800 })
            geometry = await measure('window expanded to 1200')
            near(geometry.panel.width, 700, `${app}: original preference after window restore`)

            if (app === 'markdown') {
              await resizeHost(1100)
              await page.evaluate(() => window.fileChatReview.showSiblings(2))
              geometry = await measure('outline and backlinks opened')
              near(geometry.panel.width, 368, 'Markdown subtracts both requested pane widths')
              near(geometry.auxiliaries[0].width, 232, 'Outline preferred width')
              near(geometry.auxiliaries[1].width, 260, 'Backlinks preferred width')
              await resizeHost(650)
              geometry = await measure('two auxiliary panes at 650')
              near(geometry.panel.width, 280, 'Markdown keeps a usable chat at 650')
              near(
                geometry.auxiliaries.reduce((sum, pane) => sum + pane.width, 0),
                130,
                'Auxiliary panes yield first',
              )
              await resizeHost(440)
              geometry = await measure('two auxiliary panes at 440')
              near(geometry.panel.width, 200, 'Markdown preserves chat at 440')
              near(
                geometry.auxiliaries.reduce((sum, pane) => sum + pane.width, 0),
                0,
                'Auxiliary panes reach zero without border overflow',
              )
              await resizeHost(650)
              await page.evaluate(() => window.fileChatReview.showSiblings(3))
              geometry = await measure('outline backlinks and tags at 650')
              near(geometry.panel.width, 280, 'Three auxiliary panes keep chat usable')
              near(
                geometry.auxiliaries.reduce((sum, pane) => sum + pane.width, 0),
                130,
                'Three auxiliary panes fit remaining space',
              )
              await page.evaluate(() => {
                window.fileChatReview.showSiblings(2)
                window.fileChatReview.resizeOutline(480)
              })
              await resizeHost(1100)
              geometry = await measure('resized outline preference at 1100')
              near(geometry.panel.width, 280, 'Resized outline recomputes the available chat width')
              await page.setViewportSize({ width: 1800, height: 800 })
              await resizeHost(1700)
              geometry = await measure('wide window restores chat and resized auxiliary panes')
              near(geometry.panel.width, 700, 'Wide Markdown restores saved chat')
              near(geometry.auxiliaries[0].width, 480, 'Wide Markdown restores saved outline')
              near(geometry.auxiliaries[1].width, 260, 'Wide Markdown restores backlinks')
              await page.evaluate(() => window.fileChatReview.showSiblings(0))
              await resizeHost(null)
              await page.setViewportSize({ width: 1200, height: 800 })
              geometry = await measure('auxiliary panes closed')
              near(
                geometry.preferred,
                700,
                'Markdown never overwrites chat preference during auxiliary changes',
              )
            }

            const handle = page.locator('.ai-panel-resizer')
            const bounds = await handle.boundingBox()
            await page.mouse.move(
              bounds.x + bounds.width / 2,
              bounds.y + Math.min(70, bounds.height / 2),
            )
            await page.mouse.down()
            await page.mouse.move(
              physicalRight ? 5 : 1195,
              bounds.y + Math.min(70, bounds.height / 2),
              { steps: 8 },
            )
            await page.mouse.up()
            geometry = await measure('dragged to maximum width')
            near(geometry.panel.width, 960, `${app}: drag retains 240 px for document`)
            near(geometry.preferred, 960, `${app}: deliberate drag saves the preferred width`)
            await page.setViewportSize({ width: 440, height: 800 })
            await reopenCompactPreview()
            geometry = await measure('narrow window after a wide drag')
            near(geometry.panel.width, 200, `${app}: wide drag followed by narrow restore`)
            await handle.press('End')
            near(
              await page.evaluate(() =>
                Number(localStorage.getItem(window.fileChatReview.storageKey)),
              ),
              960,
              'A clamped End key preserves preference',
            )
            await page.setViewportSize({ width: 1200, height: 800 })
            geometry = await measure('expanded window restores dragged preference')
            near(geometry.panel.width, 960, `${app}: dragged preference restored`)
            await handle.press('Home')
            geometry = await measure('keyboard Home')
            near(geometry.panel.width, 280, `${app}: keyboard sizing remains available`)
            const frames = await page.evaluate(() => ({
              count: window.fileChatReview.frameCount,
              violations: window.fileChatReview.frameViolations,
            }))
            assert.deepEqual(
              frames.violations,
              [],
              `${app} ${dir} ${side}: frame-by-frame containment`,
            )
            assert.deepEqual(errors, [], `${app} ${dir} ${side}: browser runtime errors`)
            result.observedFrames = frames.count
            result.frameViolations = frames.violations
            result.runtimeErrors = errors
            console.log(
              `PASS ${app} ${dir} ${side}: ${result.steps.length} geometry checks, ${frames.count} animation frames`,
            )
          } finally {
            await page.close()
            await fs.writeFile(
              path.join(output, 'results.json'),
              JSON.stringify(report, null, 2) + '\n',
            )
          }
        }
    } finally {
      await server.close()
    }
  }
  report.passed = true
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n')
} finally {
  await browser.close()
}
