/** @vitest-environment jsdom */
import { act, createElement, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_MEDIA_PROVIDERS, AI_SEARCH_PROVIDERS, defaultAiSettings } from '@nawa/ai-provider'
import type { FileSearchSettings, HomeApi } from '../src/shared/home-api'
import type { ConnectionsApi, ConnectionsSnapshot } from '../src/shared/connections-api'
import { SETTINGS_SECTIONS, type SettingsSection } from '../src/shared/settings-window-api'
import { SettingsModal, type SettingsModalProps } from '../src/renderer/src/SettingsModal'
import { LocaleProvider } from '../src/renderer/src/locale'

let host: HTMLDivElement
let root: Root
let snapshot: ConnectionsSnapshot
let configure: ReturnType<typeof vi.fn<ConnectionsApi['configure']>>
const onClose = vi.fn()
const onCloseCancelled = vi.fn()
const onStateChange = vi.fn()

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  onClose.mockReset()
  onCloseCancelled.mockReset()
  onStateChange.mockReset()
  window.aiOffice = {
    getTheme: async () => 'system',
    getDefaultSaveDir: async () => '',
    getAnalyticsEnabled: async () => true,
    getAutoSaveDefault: async () => ({ on: false, updatedAt: 0 }),
    getAiPanelPrefs: async () => ({ fontSize: 'default', spellcheck: true }),
    getUpdateChannel: async () => 'stable',
    getAppVersion: async () => '1.0.0',
    getAiSettings: async () => defaultAiSettings(),
    getAiMediaProviders: () => AI_MEDIA_PROVIDERS,
    getAiSearchProviders: () => AI_SEARCH_PROVIDERS,
    githubStars: async () => null,
  } as unknown as HomeApi
  snapshot = {
    accounts: [],
    secureStorageAvailable: true,
    providers: [
      {
        provider: 'google',
        clientId: 'example-desktop-client',
        tenant: 'common',
        configured: true,
        hasClientSecret: false,
      },
    ],
  }
  configure = vi.fn(async (input) => {
    snapshot = {
      ...snapshot,
      providers: [{ ...snapshot.providers[0], clientId: input.clientId }],
    }
    return structuredClone(snapshot)
  })
  window.nawaConnections = {
    get: async () => structuredClone(snapshot),
    configure,
    onChanged: () => () => {},
  } as ConnectionsApi
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  delete window.nawaConnections
  vi.unstubAllGlobals()
})

async function render(props: Partial<SettingsModalProps> = {}, lang: 'en' | 'ja' | 'ar' = 'en') {
  await act(async () => {
    root.render(
      createElement(
        LocaleProvider,
        { initial: lang },
        createElement(SettingsModal, {
          presentation: 'window',
          onClose,
          onCloseCancelled,
          onStateChange,
          ...props,
        }),
      ),
    )
  })
}

const tab = (section: SettingsSection) =>
  host.querySelector<HTMLButtonElement>(`[role="tab"][data-section="${section}"]`)!
const panel = (section: SettingsSection) =>
  document.getElementById(tab(section).getAttribute('aria-controls')!)!
const button = (text: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (element) => element.textContent?.trim() === text,
  )!
const clientInput = () =>
  host.querySelector<HTMLInputElement>('[data-setup-provider="google"] input:not([type])')!
const click = (element: HTMLElement) => act(async () => element.click())
async function waitForConnections() {
  await act(async () => {
    await import('../src/renderer/src/connections/ConnectionsSettings')
  })
}
async function key(section: SettingsSection, value: string) {
  const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
  await act(async () => tab(section).dispatchEvent(event))
  return event
}
async function fill(element: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function expectSelected(section: SettingsSection) {
  expect(tab(section).getAttribute('aria-selected')).toBe('true')
  expect(tab(section).tabIndex).toBe(0)
  expect(panel(section).hidden).toBe(false)
  expect(host.querySelectorAll('[role="tab"][aria-selected="true"]')).toHaveLength(1)
  expect(host.querySelectorAll('[role="tab"][tabindex="0"]')).toHaveLength(1)
  expect(host.querySelectorAll('[role="tabpanel"]:not([hidden])')).toHaveLength(1)
}

describe('Settings window tab navigation', () => {
  it.each(['en', 'ja', 'ar'] as const)(
    'exposes all named tab/panel pairs and no category picker in %s',
    async (lang) => {
      await render({}, lang)
      expect(host.querySelector('.set-window-host')).not.toBeNull()
      expect(host.querySelector('.set-header, .set-title, .set-close')).toBeNull()
      expect(host.querySelector('.set-overlay')).toBeNull()
      expect(host.querySelector('[aria-modal]')).toBeNull()
      expect(host.querySelector('.set-category-picker, .set-category-select')).toBeNull()
      const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
      expect(tabs.map((element) => element.dataset.section)).toEqual(SETTINGS_SECTIONS)
      expect(host.querySelector('[role="tablist"]')?.getAttribute('aria-orientation')).toBe(
        'vertical',
      )
      expect(new Set(tabs.map((element) => element.id)).size).toBe(SETTINGS_SECTIONS.length)
      for (const section of SETTINGS_SECTIONS) {
        expect(tab(section).textContent?.trim()).toBeTruthy()
        expect(panel(section).getAttribute('role')).toBe('tabpanel')
        expect(panel(section).getAttribute('aria-labelledby')).toBe(tab(section).id)
      }
      expectSelected('general')
      expect(document.activeElement).toBe(tab('general'))
      expect(onStateChange).toHaveBeenLastCalledWith({
        busy: false,
        dirty: false,
        section: 'general',
      })
    },
  )

  it.each(['en', 'ja', 'ar'] as const)(
    'activates sidebar tabs with directional arrows, Home and End in %s',
    async (lang) => {
      await render({ initialSection: 'about' }, lang)
      await key('about', 'Home')
      expectSelected('general')
      expect(document.activeElement).toBe(tab('general'))
      await key('general', 'ArrowDown')
      expectSelected('appearance')
      expect(document.activeElement).toBe(tab('appearance'))
      await key('appearance', 'ArrowUp')
      expectSelected('general')
      await key('general', 'ArrowUp')
      expectSelected('about')
      await key('about', 'ArrowRight')
      expectSelected('general')
      await key('general', 'End')
      expectSelected('about')
      expect(document.activeElement).toBe(tab('about'))
      expect((await key('about', 'PageDown')).defaultPrevented).toBe(false)
      expectSelected('about')
      await key('about', 'ArrowDown')
      expectSelected('general')
    },
  )

  it.each([true, false])(
    'handles a native close during an automatic preference write (success=%s)',
    async (success) => {
      const closeRequestRef = createRef<() => void>()
      let finish!: () => void
      Object.assign(window.aiOffice, {
        setAutoSaveDefault: () =>
          new Promise<void>((resolve, reject) => {
            finish = () => (success ? resolve() : reject(new Error('Read only')))
          }),
      })
      await render({ initialSection: 'general', closeRequestRef })
      await click(host.querySelector<HTMLButtonElement>('[aria-label="Auto-save all documents"]')!)
      expect(onStateChange).toHaveBeenLastCalledWith({
        busy: true,
        dirty: false,
        section: 'general',
      })
      await act(async () => closeRequestRef.current!())
      expect(onClose).not.toHaveBeenCalled()
      expect(onCloseCancelled).not.toHaveBeenCalled()
      await act(async () => finish())
      expect(onStateChange).toHaveBeenLastCalledWith({
        busy: false,
        dirty: false,
        section: 'general',
      })
      if (success) {
        expect(onClose).toHaveBeenCalledOnce()
        expect(onCloseCancelled).not.toHaveBeenCalled()
      } else {
        expect(onClose).not.toHaveBeenCalled()
        expect(onCloseCancelled).toHaveBeenCalledOnce()
        expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not save')
      }
    },
  )

  it('finds settings by keyword and clears the search after navigation', async () => {
    await render({ presentation: 'panel', initialSection: 'general' })
    const search = host.querySelector<HTMLInputElement>('.set-search input')!
    await fill(search, 'Outlook')
    await click(host.querySelector<HTMLButtonElement>('.set-search-results button')!)
    expectSelected('connections')
    expect(search.value).toBe('')
    expect(host.querySelector('.set-search-results')).toBeNull()
  })

  it('reports dirty and busy state across tabs and preserves the native close guard', async () => {
    const closeRequestRef = createRef<() => void>()
    await render({ initialSection: 'connections', closeRequestRef })
    await waitForConnections()
    await fill(clientInput(), 'draft-public-client')
    expect(onStateChange).toHaveBeenLastCalledWith({
      busy: false,
      dirty: true,
      section: 'connections',
    })
    clientInput().focus()
    await act(async () => closeRequestRef.current!())
    expect(host.querySelector('.set-close-prompt')).not.toBeNull()
    expect(document.activeElement).toBe(button('Keep editing'))
    expect(onClose).not.toHaveBeenCalled()
    await click(button('Keep editing'))
    expect(document.activeElement).toBe(clientInput())
    expect(onCloseCancelled).toHaveBeenCalledOnce()

    let finish!: () => void
    configure.mockImplementationOnce(
      (input) =>
        new Promise((resolve) => {
          finish = () => {
            snapshot.providers[0].clientId = input.clientId
            resolve(structuredClone(snapshot))
          }
        }),
    )
    await click(button('Save Google setup'))
    await click(tab('about'))
    expect(onStateChange).toHaveBeenLastCalledWith({ busy: true, dirty: true, section: 'about' })
    await act(async () => closeRequestRef.current!())
    expect(onClose).not.toHaveBeenCalled()
    expect(onCloseCancelled).toHaveBeenCalledTimes(2)
    expect(host.querySelector('.set-close-prompt')).toBeNull()
    await act(async () => finish())
    expect(onStateChange).toHaveBeenLastCalledWith({ busy: false, dirty: false, section: 'about' })
    await act(async () => closeRequestRef.current!())
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('clears a pending native close intent when navigating away from its discard prompt', async () => {
    const closeRequestRef = createRef<() => void>()
    await render({ initialSection: 'connections', closeRequestRef })
    await waitForConnections()
    await fill(clientInput(), 'retained-client-draft')
    await act(async () => closeRequestRef.current!())
    await click(tab('about'))
    expect(onCloseCancelled).toHaveBeenCalledOnce()
    expect(host.querySelector('.set-close-prompt')).toBeNull()
    await click(tab('connections'))
    expect(clientInput().value).toBe('retained-client-draft')
    await act(async () => closeRequestRef.current!())
    await click(button('Discard and close'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('selects deep-linked sections and focuses requested media blocks without losing other drafts', async () => {
    await render({ initialSection: 'connections' })
    await waitForConnections()
    await fill(clientInput(), 'preserved-deep-link-draft')
    await render({ target: { section: 'aiMedia', block: 'image' } })
    expectSelected('aiMedia')
    expect(document.activeElement?.querySelector('.set-pane-subtitle')?.textContent).toMatch(
      /image/i,
    )
    await render({ target: { section: 'aiMedia', block: 'video' } })
    expect(document.activeElement?.querySelector('.set-pane-subtitle')?.textContent).toMatch(
      /video/i,
    )
    await click(tab('connections'))
    expect(clientInput().value).toBe('preserved-deep-link-draft')
  })

  it('waits for local file-search settings before focusing their deep-linked block', async () => {
    let finish!: (settings: FileSearchSettings) => void
    const pending = new Promise<FileSearchSettings>((resolve) => {
      finish = resolve
    })
    window.aiOffice.getFileSearchSettings = () => pending
    await render({ target: { section: 'aiMedia', block: 'rerank' } })
    expectSelected('aiMedia')
    expect(host.textContent).not.toContain('Local file search')
    await act(async () =>
      finish({
        rerank: false,
        endpoint: 'openrouter',
        keys: {
          openrouter: '',
          direct: '',
          perplexity: '',
          liquid: '',
          cloudflare: '',
          kev: '',
          rizzo: '',
          custom: '',
        },
        customBaseUrl: '',
        customModel: '',
        cloudflareAccountId: '',
        cloudflareModel: '',
      }),
    )
    expect(document.activeElement?.querySelector('.set-pane-subtitle')?.textContent).toBe(
      'Local file search',
    )
  })

  it('refocuses a repeated request for the same settings block', async () => {
    await render({ target: { section: 'aiMedia', block: 'image' } })
    const block = document.activeElement
    expect(block?.querySelector('.set-pane-subtitle')?.textContent).toMatch(/image/i)
    tab('aiMedia').focus()
    expect(document.activeElement).toBe(tab('aiMedia'))
    await render({ target: { section: 'aiMedia', block: 'image' } })
    expect(document.activeElement).toBe(block)
  })

  it('consumes a deep link once and preserves manual tab navigation scroll and focus', async () => {
    await render({ target: { section: 'aiMedia', block: 'image' } })
    const pane = host.querySelector<HTMLElement>('.set-pane')!
    pane.scrollTop = 360
    await click(tab('about'))
    pane.scrollTop = 20
    tab('aiMedia').focus()
    await click(tab('aiMedia'))
    expectSelected('aiMedia')
    expect(pane.scrollTop).toBe(360)
    expect(document.activeElement).toBe(tab('aiMedia'))
  })
})
