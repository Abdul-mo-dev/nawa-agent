import { spawn, type ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, expect } from '@playwright/test'
import { screenshotPath } from './helpers'

test('browser linked notes use the mounted folder and open another rich editor tab', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const root = await mkdtemp(join(tmpdir(), 'nawa-browser-wiki-'))
  const notes = join(root, 'notes')
  await mkdir(join(notes, 'sub'), { recursive: true })
  const original = '# Index\n\n[[sub/Target#Details|Open target]]\n\n#work\n'
  await writeFile(join(notes, 'Index.md'), original)
  await writeFile(
    join(notes, 'sub', 'Target.md'),
    '# Target\n\n## Details\n\nDestination\n\n#work\n',
  )
  const require = createRequire(resolve('apps/browser/package.json'))
  const { ELECTRON_RUN_AS_NODE: _unused, ...env } = process.env
  let proc: ChildProcess | undefined
  try {
    proc = spawn(
      require('electron'),
      [
        resolve('apps/browser'),
        '--port',
        '0',
        '--state-dir',
        join(root, 'state'),
        '--mount',
        notes,
        '--no-open',
      ],
      { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const launchUrl = await new Promise<string>((done, fail) => {
      let log = ''
      const timer = setTimeout(
        () => fail(new Error('Browser engine did not start: ' + log)),
        30_000,
      )
      const consume = (chunk: Buffer) => {
        log += chunk.toString()
        const url = /http:\/\/127\.0\.0\.1:\d+\/#token=[a-f0-9]+/.exec(log)?.[0]
        if (url) {
          clearTimeout(timer)
          done(url)
        }
      }
      proc!.stdout!.on('data', consume)
      proc!.stderr!.on('data', consume)
      proc!.once('error', (error) => {
        clearTimeout(timer)
        fail(error)
      })
      proc!.once('exit', (code) => {
        clearTimeout(timer)
        fail(new Error(`Browser engine exited ${code}: ${log}`))
      })
    })
    await page.goto(launchUrl)
    await expect(page.locator('#connection-status')).toHaveText('Connected to this computer')
    await page.locator('#file-list').getByText('Index.md', { exact: true }).click()
    const index = page.frameLocator('iframe[title="Nawa markdown: Index.md"]')
    await expect(index.locator('.doc-editor h1')).toHaveText('Index')
    await expect(index.getByRole('button', { name: 'Skills', exact: true })).toHaveCount(0)
    await expect(index.locator('.wiki-link-resolved:not(.wiki-alias-hidden)')).toBeVisible()
    await index
      .locator('.wiki-link-resolved:not(.wiki-alias-hidden)')
      .click({ modifiers: ['ControlOrMeta'] })
    const target = page.frameLocator('iframe[title="Nawa markdown: Target.md"]')
    await expect(target.locator('.doc-editor h1')).toHaveText('Target')
    await expect
      .poll(() =>
        target
          .locator('.doc-editor')
          .evaluate(
            () => window.getSelection()?.anchorNode?.parentElement?.closest('h2')?.textContent,
          ),
      )
      .toBe('Details')
    await target.getByRole('button', { name: 'Backlinks', exact: true }).click()
    await expect(
      target
        .getByRole('complementary', { name: 'Backlinks' })
        .getByRole('button', { name: 'Index sub/Target#Details', exact: true }),
    ).toBeVisible()
    await target.getByRole('button', { name: 'Graph view', exact: true }).click()
    await expect(target.locator('.graph-note-links button')).toHaveCount(2)
    await page.screenshot({ path: screenshotPath('genoffice-browser-wiki-graph') })
    await target.getByRole('button', { name: 'Close the graph', exact: true }).click()
    await target
      .getByRole('complementary', { name: 'Backlinks' })
      .getByRole('button', { name: 'Index sub/Target#Details', exact: true })
      .click()
    await expect(index.locator('.doc-editor')).toBeVisible()
    expect(await readFile(join(notes, 'Index.md'), 'utf8')).toBe(original)
  } finally {
    await page.goto('about:blank')
    if (proc && proc.exitCode === null) {
      const exited = new Promise<void>((done) => proc!.once('exit', () => done()))
      proc.kill()
      await exited
    }
  }
})
