import { expect, test } from '@playwright/test'
import { closeAndSaveVideo, launchShell } from './helpers'

test('settings use configured providers and expose no hosted account or project APIs', async () => {
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'provider-settings' })
  try {
    const state = await launched.page.evaluate(async () => {
      const api = window.aiOffice
      const removed = [
        'accountStatus',
        'accountLogin',
        'accountLogout',
        'openCreditUsage',
        'cloudProjectsSync',
        'aiGskStatus',
      ]
      return {
        exposed: removed.filter(
          (name) => typeof (api as unknown as Record<string, unknown>)[name] === 'function',
        ),
        settings: await api.getAiSettings(),
        chat: await api.getAiProviders(),
        media: await api.getAiMediaProviders(),
        search: await api.getAiSearchProviders(),
      }
    })
    expect(state.exposed).toEqual([])
    expect(state.settings.provider).toBe('custom')
    expect(state.settings.media?.imageProvider).toBe('disabled')
    expect(state.settings.search?.provider).toBe('auto')
    for (const catalog of [state.chat, state.media, state.search])
      expect(catalog.some((provider) => String(provider.id) === 'genspark')).toBe(false)

    await launched.page.getByRole('button', { name: 'Settings', exact: true }).first().click()
    const dialog = launched.page.getByRole('dialog', { name: 'Settings', exact: true })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Account', exact: true })).toHaveCount(0)
    await expect(dialog).not.toContainText(/Genspark|sign in to Genspark|GenTeam/i)
  } finally {
    await closeAndSaveVideo(launched, 'provider-settings')
  }
})
