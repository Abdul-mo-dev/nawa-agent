import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('Nawa migrates legacy editor storage before opening a document', async () => {
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'nawa-brand-migration' })
  try {
    await launched.app.evaluate(async ({ BrowserWindow }) => {
      const hidden = new BrowserWindow({
        show: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      })
      try {
        await hidden.loadURL('genoffice-app://docs/__nawa_brand_migration__')
        await hidden.webContents.executeJavaScript(`
          localStorage.setItem('genoffice.brand-test.history', JSON.stringify({ text: 'Saved before the rebrand' }));
          localStorage.setItem('genoffice.brand-test.preference', 'old');
        `)
        await hidden.loadURL('nawa-app://docs/__nawa_brand_migration__')
        await hidden.webContents.executeJavaScript(
          "localStorage.setItem('nawa.brand-test.preference', 'current')",
        )
      } finally {
        hidden.destroy()
      }
    })
    await launched.page.evaluate(
      (file) => window.aiOffice.openPath(file),
      resolve(__dirname, 'assets/justify-pagegap-fr.docx'),
    )
    const editor = await waitForPageWithUrl(launched.app, 'nawa-app://docs/')
    await expect(editor.locator('.nawa-chat-brand')).toHaveText('Nawa')
    const state = await editor.evaluate(() => ({
      history: localStorage.getItem('nawa.brand-test.history'),
      preference: localStorage.getItem('nawa.brand-test.preference'),
      completed: localStorage.getItem('nawa.brand-migration.v1'),
    }))
    expect(JSON.parse(state.history!)).toEqual({ text: 'Saved before the rebrand' })
    expect(state.preference).toBe('current')
    expect(state.completed).toBe('done')
    await editor.evaluate(() => localStorage.removeItem('nawa.brand-test.history'))
    await editor.reload()
    await expect(editor.locator('.nawa-chat-brand')).toHaveText('Nawa')
    expect(await editor.evaluate(() => localStorage.getItem('nawa.brand-test.history'))).toBeNull()
    const status = await launched.page.evaluate(() => window.aiOfficeIntegrations!.status())
    expect(status.skillVersion).toBe('2.67.3')
  } finally {
    await closeAndSaveVideo(launched, 'nawa-brand-migration')
  }
})
