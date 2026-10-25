// Modified for Nawa: verify native Nawa origins and preference persistence.
import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('Nawa opens documents on its own origin and retains current preferences', async () => {
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'nawa-branding' })
  try {
    await launched.page.evaluate(
      (file) => window.aiOffice.openPath(file),
      resolve(__dirname, 'assets/justify-pagegap-fr.docx'),
    )
    const editor = await waitForPageWithUrl(launched.app, 'nawa-app://docs/')
    await expect(editor.locator('.nawa-chat-brand')).toHaveText('Nawa')
    await editor.evaluate(() => {
      localStorage.setItem('nawa.brand-test.history', JSON.stringify({ text: 'Saved in Nawa' }))
      localStorage.setItem('nawa.brand-test.preference', 'current')
    })
    await editor.reload()
    await expect(editor.locator('.nawa-chat-brand')).toHaveText('Nawa')
    const state = await editor.evaluate(() => ({
      history: localStorage.getItem('nawa.brand-test.history'),
      preference: localStorage.getItem('nawa.brand-test.preference'),
    }))
    expect(JSON.parse(state.history!)).toEqual({ text: 'Saved in Nawa' })
    expect(state.preference).toBe('current')
    await editor.evaluate(() => localStorage.removeItem('nawa.brand-test.history'))
    await editor.reload()
    await expect(editor.locator('.nawa-chat-brand')).toHaveText('Nawa')
    expect(await editor.evaluate(() => localStorage.getItem('nawa.brand-test.history'))).toBeNull()
    const status = await launched.page.evaluate(() => window.aiOfficeIntegrations!.status())
    expect(status.skillVersion).toBe('2.67.3')
  } finally {
    await closeAndSaveVideo(launched, 'nawa-branding')
  }
})
