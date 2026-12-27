/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HomeApi } from '../src/shared/home-api'
import type {
  ConnectedAccount,
  ConnectionConnectInput,
  ConnectionSetupInput,
  ConnectionsApi,
  ConnectionsSnapshot,
} from '../src/shared/connections-api'
import { ConnectionsSettings } from '../src/renderer/src/connections/ConnectionsSettings'
import { connectionsCopy } from '../src/renderer/src/connections/connections-copy'
import { LocaleProvider } from '../src/renderer/src/locale'
import { SettingsModal } from '../src/renderer/src/SettingsModal'

;(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root
let snapshot: ConnectionsSnapshot
let api: ReturnType<typeof bridge>
let listeners: Set<() => void>

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const account = (patch: Partial<ConnectedAccount> = {}): ConnectedAccount => ({
  id: 'google-first',
  provider: 'google',
  email: 'first@example.test',
  displayName: 'First account',
  services: [{ service: 'gmail', access: 'read' }],
  status: 'connected',
  connectedAt: '2026-12-12T01:00:00Z',
  updatedAt: '2026-12-12T01:00:00Z',
  ...patch,
})
const emit = () => listeners.forEach((listener) => listener())
function bridge() {
  return {
    get: vi.fn(async () => clone(snapshot)),
    configure: vi.fn(async (input: ConnectionSetupInput) => {
      snapshot.providers = snapshot.providers.map((provider) =>
        provider.provider === input.provider
          ? {
              ...provider,
              clientId: input.clientId,
              tenant: input.tenant ?? provider.tenant,
              hasClientSecret: input.clearClientSecret
                ? false
                : !!input.clientSecret || provider.hasClientSecret,
              configured: !!input.clientId,
            }
          : provider,
      )
      emit()
      return clone(snapshot)
    }),
    connect: vi.fn(async (input: ConnectionConnectInput) => {
      const previous = snapshot.accounts.find((item) => item.id === input.accountId)
      const next = account({
        ...previous,
        id: input.accountId ?? `${input.provider}-${snapshot.accounts.length}`,
        provider: input.provider,
        email: previous?.email ?? `new-${snapshot.accounts.length}@example.test`,
        services: clone(input.services),
        status: 'connected',
        lastError: undefined,
      })
      snapshot.accounts = [...snapshot.accounts.filter((item) => item.id !== next.id), next]
      snapshot.connecting = undefined
      emit()
      return clone(next)
    }),
    cancel: vi.fn(async () => {
      snapshot.connecting = undefined
      emit()
    }),
    disconnect: vi.fn(async (id: string) => {
      snapshot.accounts = snapshot.accounts.filter((item) => item.id !== id)
      emit()
    }),
    onChanged: vi.fn((callback: () => void) => {
      listeners.add(callback)
      return () => listeners.delete(callback)
    }),
  } satisfies ConnectionsApi
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  listeners = new Set()
  snapshot = {
    accounts: [],
    secureStorageAvailable: true,
    providers: [
      {
        provider: 'google',
        clientId: 'google-public-id',
        tenant: '',
        hasClientSecret: false,
        configured: true,
      },
      {
        provider: 'microsoft',
        clientId: 'microsoft-public-id',
        tenant: 'common',
        hasClientSecret: false,
        configured: true,
      },
    ],
  }
  api = bridge()
  window.nawaConnections = api
  window.aiOffice = {
    getTheme: async () => 'system',
    getDefaultSaveDir: async () => '',
    getAnalyticsEnabled: async () => true,
    getAutoSaveDefault: async () => ({ on: false, updatedAt: 0 }),
    getAiPanelPrefs: async () => ({ fontSize: 'default', spellcheck: true }),
    getUpdateChannel: async () => 'stable',
    getAppVersion: async () => '1.0.0',
    githubStars: async () => null,
  } as unknown as HomeApi
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  delete window.nawaConnections
  vi.unstubAllGlobals()
})

async function render(lang: 'en' | 'ja' | 'ar' = 'en', modal = false, onClose = vi.fn()) {
  await act(async () =>
    root.render(
      createElement(
        LocaleProvider,
        { initial: lang },
        modal
          ? createElement(SettingsModal, { initialSection: 'connections', onClose })
          : createElement(ConnectionsSettings),
      ),
    ),
  )
}
function button(text: string, scope: ParentNode = host): HTMLButtonElement {
  const found = [...scope.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === text,
  )
  expect(found, `Button ${text}`).toBeTruthy()
  return found!
}
function namedButton(label: string, scope: ParentNode = host): HTMLButtonElement {
  const found = [...scope.querySelectorAll('button')].find(
    (item) => item.getAttribute('aria-label') === label,
  )
  expect(found, `Button ${label}`).toBeTruthy()
  return found!
}
async function click(element: HTMLElement) {
  await act(async () => element.click())
}
async function select(element: HTMLSelectElement, value: string) {
  await act(async () => {
    element.value = value
    element.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
async function fill(element: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function service(scope: ParentNode, name: string) {
  const found = [...scope.querySelectorAll<HTMLSelectElement>('select')].find(
    (element) => element.getAttribute('aria-label') === `${name} access`,
  )
  expect(found).toBeTruthy()
  return found!
}
const provider = (name: string) => host.querySelector<HTMLElement>(`[data-new-provider="${name}"]`)!
const setup = (name: string) =>
  host.querySelector<HTMLFormElement>(`[data-setup-provider="${name}"]`)!
const saved = (id: string) => host.querySelector<HTMLElement>(`[data-account-id="${id}"]`)!
async function changeCategory(value: string) {
  await click(host.querySelector<HTMLButtonElement>(`[role="tab"][data-section="${value}"]`)!)
}

describe('Connected accounts settings', () => {
  it.each(['en', 'ja', 'ar'] as const)(
    'shows truthful desktop availability without a bridge in %s',
    async (lang) => {
      delete window.nawaConnections
      await render(lang)
      expect(host.textContent).toContain(connectionsCopy[lang].desktopOnly)
      expect(host.querySelectorAll('button,input,select')).toHaveLength(0)
      expect(host.querySelector('.connections-settings')?.getAttribute('dir')).toBe(
        lang === 'ar' ? 'rtl' : 'ltr',
      )
    },
  )

  it('retries a failed initial read and renders no fake account state', async () => {
    api.get.mockRejectedValueOnce(new Error('Account store could not be opened.'))
    await render()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'Account store could not be opened.',
    )
    expect(host.querySelectorAll('[data-new-provider]')).toHaveLength(0)
    await click(button('Retry'))
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.textContent).toContain('No accounts connected yet.')
  })

  it('keeps setup and services together for the chosen provider, retaining drafts', async () => {
    await render()
    const google = provider('google').parentElement!
    const microsoft = provider('microsoft').parentElement!
    const switchTo = (provider: string) =>
      click(
        host.querySelector<HTMLButtonElement>(
          '.connection-providers button[aria-controls$="-' + provider + '"]',
        )!,
      )
    expect(google.hidden).toBe(false)
    expect(microsoft.hidden).toBe(true)
    expect(google.contains(setup('google'))).toBe(true)
    await select(service(google, 'Gmail'), 'read-write')
    await switchTo('microsoft')
    expect(google.hidden).toBe(true)
    expect(microsoft.hidden).toBe(false)
    expect(microsoft.contains(setup('microsoft'))).toBe(true)
    await switchTo('google')
    expect(service(google, 'Gmail').value).toBe('read-write')
    expect(api.connect).not.toHaveBeenCalled()
  })

  it('starts read only and submits exactly the selected services for an additional account', async () => {
    snapshot.accounts = [
      account(),
      account({ id: 'google-second', email: 'second@example.test', displayName: 'Second account' }),
    ]
    await render()
    expect(host.querySelectorAll('[data-account-id]')).toHaveLength(2)
    expect(
      [...host.querySelectorAll<HTMLSelectElement>('.connection-services select')].map(
        (element) => element.value,
      ),
    ).toEqual(['read', 'read', 'read', 'read', 'off'])
    await select(service(provider('google'), 'Google Drive'), 'off')
    await select(service(provider('google'), 'Gmail'), 'read-write')
    await click(button('Connect Google'))
    expect(api.connect).toHaveBeenCalledExactlyOnceWith({
      provider: 'google',
      services: [{ service: 'gmail', access: 'read-write' }],
    })
    expect(host.querySelectorAll('[data-account-id]')).toHaveLength(3)
    expect(service(provider('google'), 'Gmail').value).toBe('read')
    expect(service(provider('google'), 'Google Drive').value).toBe('read')
  })

  it('keeps personal Microsoft sign-in available by making Teams opt-in for a combined setup', async () => {
    await render()
    const teams = service(provider('microsoft'), 'Teams (work or school)')
    expect(teams.value).toBe('off')
    expect(teams.querySelector<HTMLOptionElement>('option[value="read"]')!.disabled).toBe(false)
    await click(button('Connect Microsoft'))
    expect(api.connect).toHaveBeenCalledExactlyOnceWith({
      provider: 'microsoft',
      services: [
        { service: 'outlook', access: 'read' },
        { service: 'onedrive', access: 'read' },
      ],
    })
  })

  it('requires a service and excludes Teams from personal-only Microsoft setup', async () => {
    snapshot.providers[1].tenant = 'consumers'
    await render()
    const microsoft = provider('microsoft')
    const teams = service(microsoft, 'Teams (work or school)')
    expect(teams.value).toBe('off')
    expect(teams.querySelector<HTMLOptionElement>('option[value="read"]')!.disabled).toBe(true)
    expect(microsoft.textContent).toContain(
      'Teams is unavailable with the personal-accounts-only setup.',
    )
    await select(service(provider('google'), 'Gmail'), 'off')
    await select(service(provider('google'), 'Google Drive'), 'off')
    expect(button('Connect Google').disabled).toBe(true)
    expect(provider('google').textContent).toContain('Choose at least one service')
    expect(api.connect).not.toHaveBeenCalled()
  })

  it('reconnects the exact account and existing access without upgrading permissions', async () => {
    snapshot.accounts = [
      account({
        status: 'reconnect-required',
        lastError: 'The previous grant was revoked.',
        services: [{ service: 'google-drive', access: 'read-write' }],
      }),
    ]
    await render()
    expect(saved('google-first').textContent).toContain('Sign in again')
    expect(saved('google-first').textContent).toContain('The previous grant was revoked.')
    await click(namedButton('Reconnect first@example.test'))
    expect(api.connect).toHaveBeenCalledExactlyOnceWith({
      provider: 'google',
      accountId: 'google-first',
      services: [{ service: 'google-drive', access: 'read-write' }],
    })
    expect(host.querySelectorAll('[data-account-id]')).toHaveLength(1)
    expect(saved('google-first').querySelector('.connection-state')?.textContent).toBe('Connected')
  })

  it('applies edited access only through reauthorization and retains choices while collapsed', async () => {
    snapshot.accounts = [account()]
    await render()
    const card = saved('google-first')
    await click(namedButton('Manage access for first@example.test'))
    await select(service(card, 'Gmail'), 'read-write')
    await click(namedButton('Manage access for first@example.test'))
    await click(namedButton('Manage access for first@example.test'))
    expect(service(card, 'Gmail').value).toBe('read-write')
    expect(api.connect).not.toHaveBeenCalled()
    await click(button('Update access in browser', card))
    expect(api.connect).toHaveBeenCalledExactlyOnceWith({
      provider: 'google',
      accountId: 'google-first',
      services: [{ service: 'gmail', access: 'read-write' }],
    })
    expect(card.querySelector('.connection-access-editor')).toBeNull()
    expect(card.textContent).toContain('Read and write')
  })

  it('keeps the sign-in operation across categories and cancels without displaying a failure', async () => {
    let rejectConnect!: (error: Error) => void
    api.connect.mockImplementationOnce(async () => {
      snapshot.connecting = 'google'
      emit()
      return new Promise((_resolve, reject) => {
        rejectConnect = reject
      })
    })
    api.cancel.mockImplementationOnce(async () => {
      snapshot.connecting = undefined
      rejectConnect(new Error('Sign-in cancelled.'))
      emit()
    })
    const onClose = vi.fn()
    await render('en', true, onClose)
    await click(button('Connect Google'))
    expect(host.textContent).toContain('Complete sign-in in your system browser.')
    await changeCategory('about')
    expect(host.querySelector<HTMLButtonElement>('.set-close')!.disabled).toBe(true)
    expect(onClose).not.toHaveBeenCalled()
    await changeCategory('connections')
    await click(button('Cancel sign-in'))
    expect(api.cancel).toHaveBeenCalledOnce()
    expect(host.querySelector('.connection-sign-in')).toBeNull()
    expect(host.querySelector('.connections-settings [role="alert"]')).toBeNull()
    expect(host.textContent).toContain('Sign-in cancelled.')
    expect(host.querySelector<HTMLButtonElement>('.set-close')!.disabled).toBe(false)
  })

  it('shows a safe connection failure and allows another attempt', async () => {
    api.connect.mockRejectedValueOnce(
      new Error('Your organization requires administrator approval.'),
    )
    await render()
    await click(button('Connect Microsoft'))
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('administrator approval')
    expect(button('Connect Microsoft').disabled).toBe(false)
    await click(button('Connect Microsoft'))
    expect(api.connect).toHaveBeenCalledTimes(2)
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.querySelectorAll('[data-account-id]')).toHaveLength(1)
  })

  it('can cancel a globally reported sign-in started in another window', async () => {
    snapshot.connecting = 'microsoft'
    await render()
    expect(host.querySelector('.connection-sign-in')?.textContent).toContain(
      'Signing in with Microsoft',
    )
    expect(button('Connect Google').disabled).toBe(true)
    await click(button('Cancel sign-in'))
    expect(api.cancel).toHaveBeenCalledOnce()
    expect(api.connect).not.toHaveBeenCalled()
    expect(host.querySelector('.connection-sign-in')).toBeNull()
    expect(button('Connect Google').disabled).toBe(false)
  })

  it('ignores a failed stale read after a newer account snapshot arrives', async () => {
    let rejectRead!: (error: Error) => void
    api.get.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectRead = reject
        }),
    )
    await render()
    snapshot.accounts = [account()]
    await act(async () => emit())
    expect(saved('google-first')).toBeTruthy()
    await act(async () => rejectRead(new Error('An old read failed.')))
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(saved('google-first')).toBeTruthy()
  })

  it('confirms local disconnection, explains consent, and keeps the account on failure', async () => {
    snapshot.accounts = [account()]
    api.disconnect.mockRejectedValueOnce(new Error('Secure storage is temporarily locked.'))
    await render()
    await click(namedButton('Disconnect first@example.test'))
    expect(api.disconnect).not.toHaveBeenCalled()
    expect(host.querySelector('.connection-confirm')?.textContent).toContain(
      'It does not revoke provider consent.',
    )
    await click(button('Keep account'))
    expect(host.querySelector('.connection-confirm')).toBeNull()
    await click(namedButton('Disconnect first@example.test'))
    await click(button('Disconnect from Nawa'))
    expect(saved('google-first')).toBeTruthy()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'Secure storage is temporarily locked.',
    )
    await click(button('Disconnect from Nawa'))
    expect(api.disconnect).toHaveBeenLastCalledWith('google-first')
    expect(host.querySelectorAll('[data-account-id]')).toHaveLength(0)
    expect(host.textContent).toContain('Account disconnected from Nawa on this computer.')
  })

  it('never reads back a stored secret and only sends replacement or explicit removal', async () => {
    snapshot.providers[0].hasClientSecret = true
    await render()
    const form = setup('google')
    const secret = form.querySelector<HTMLInputElement>('input[type="password"]')!
    expect(secret.value).toBe('')
    expect(form.textContent).toContain('A client secret is saved in secure storage.')
    await fill(form.querySelector<HTMLInputElement>('input:not([type])')!, 'another-public-id')
    await click(button('Save Google setup', form))
    expect(api.configure).toHaveBeenLastCalledWith({
      provider: 'google',
      clientId: 'another-public-id',
    })
    await fill(secret, 'new-desktop-secret')
    expect(host.textContent).not.toContain('new-desktop-secret')
    await click(button('Save Google setup', form))
    expect(api.configure).toHaveBeenLastCalledWith({
      provider: 'google',
      clientId: 'another-public-id',
      clientSecret: 'new-desktop-secret',
    })
    expect(secret.value).toBe('')
    await click(form.querySelector<HTMLInputElement>('input[type="checkbox"]')!)
    await click(button('Save Google setup', form))
    expect(api.configure).toHaveBeenLastCalledWith({
      provider: 'google',
      clientId: 'another-public-id',
      clearClientSecret: true,
    })
    expect(form.textContent).toContain('No client secret is saved.')
  })

  it('validates a specific Microsoft tenant and sends no Microsoft secret field', async () => {
    await render()
    const form = setup('microsoft')
    await select(form.querySelector('select')!, 'specific')
    await click(button('Save Microsoft setup', form))
    expect(api.configure).not.toHaveBeenCalled()
    expect(form.querySelector('[role="alert"]')?.textContent).toContain('tenant ID (UUID)')
    await fill(
      form.querySelectorAll<HTMLInputElement>('input')[1],
      '12345678-1234-1234-1234-123456789abc',
    )
    await click(button('Save Microsoft setup', form))
    expect(api.configure).toHaveBeenLastCalledWith({
      provider: 'microsoft',
      clientId: 'microsoft-public-id',
      tenant: '12345678-1234-1234-1234-123456789abc',
    })
    expect(form.querySelector('input[type="password"]')).toBeNull()
  })

  it('retains failed setup edits for retry without rendering the typed secret as text', async () => {
    api.configure.mockRejectedValueOnce(new Error('Provider setup could not be stored securely.'))
    await render('en', true)
    const form = setup('google')
    const secret = form.querySelector<HTMLInputElement>('input[type="password"]')!
    await fill(form.querySelector<HTMLInputElement>('input:not([type])')!, 'replacement-client-id')
    await fill(secret, 'transient-desktop-secret')
    await click(button('Save Google setup', form))
    expect(host.querySelector('.connection-feedback[role="alert"]')?.textContent).toContain(
      'could not be stored securely',
    )
    expect(host.textContent).not.toContain('transient-desktop-secret')
    await changeCategory('about')
    await changeCategory('connections')
    expect(secret.value).toBe('transient-desktop-secret')
    expect(button('Save Google setup', form).disabled).toBe(false)
    await click(button('Save Google setup', form))
    expect(api.configure).toHaveBeenCalledTimes(2)
    expect(secret.value).toBe('')
    expect(host.querySelector('.connection-feedback[role="alert"]')).toBeNull()
  })

  it('preserves setup drafts across categories and blocks dismissal while saving', async () => {
    const onClose = vi.fn()
    await render('en', true, onClose)
    const form = setup('google')
    const client = form.querySelector<HTMLInputElement>('input:not([type])')!
    await fill(client, 'draft-client-id')
    await changeCategory('about')
    expect(
      host
        .querySelector('[data-section="connections"] .set-nav-activity')
        ?.getAttribute('aria-label'),
    ).toContain('Unsaved')
    await click(host.querySelector<HTMLButtonElement>('.set-close')!)
    expect(onClose).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Discard unsaved settings?')
    await click(button('Keep editing'))
    await changeCategory('connections')
    expect(client.value).toBe('draft-client-id')
    let finish!: () => void
    api.configure.mockImplementationOnce(async (input) => {
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      snapshot.providers[0].clientId = input.clientId
      return clone(snapshot)
    })
    await click(button('Save Google setup', form))
    await changeCategory('about')
    expect(host.querySelector<HTMLButtonElement>('.set-close')!.disabled).toBe(true)
    await act(async () => finish())
    expect(host.querySelector<HTMLButtonElement>('.set-close')!.disabled).toBe(false)
    expect(host.querySelector('[data-section="connections"] .set-nav-activity')).toBeNull()
    await click(host.querySelector<HTMLButtonElement>('.set-close')!)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('opens Connections only on its first category visit and keeps its setup draft mounted', async () => {
    await act(async () =>
      root.render(
        createElement(
          LocaleProvider,
          { initial: 'en' },
          createElement(SettingsModal, { initialSection: 'general', onClose: vi.fn() }),
        ),
      ),
    )
    expect(api.get).not.toHaveBeenCalled()
    expect(host.querySelector('.connections-settings')).toBeNull()
    await changeCategory('connections')
    expect(api.get).toHaveBeenCalledOnce()
    const form = setup('google')
    const client = form.querySelector<HTMLInputElement>('input:not([type])')!
    await fill(client, 'lazy-loaded-draft-client-id')
    await changeCategory('general')
    await changeCategory('connections')
    expect(api.get).toHaveBeenCalledOnce()
    expect(setup('google')).toBe(form)
    expect(client.value).toBe('lazy-loaded-draft-client-id')
  })

  it('blocks sign-in and configuration when secure storage is unavailable', async () => {
    snapshot.secureStorageAvailable = false
    snapshot.storageError = 'The operating system key store is unavailable.'
    await render()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'Secure account storage is unavailable.',
    )
    expect(button('Connect Google').disabled).toBe(true)
    expect(button('Connect Microsoft').disabled).toBe(true)
    await fill(setup('google').querySelector<HTMLInputElement>('input:not([type])')!, 'another-id')
    expect(button('Save Google setup').disabled).toBe(true)
    expect(api.connect).not.toHaveBeenCalled()
    expect(api.configure).not.toHaveBeenCalled()
  })

  it('shows a damaged vault even when encryption is available and only enables changes after recovery', async () => {
    snapshot.storageError = 'Connected account storage could not be unlocked.'
    await render()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(snapshot.storageError)
    expect(host.textContent).not.toContain('No accounts connected yet.')
    expect(button('Connect Google').disabled).toBe(true)
    expect(button('Connect Microsoft').disabled).toBe(true)
    const form = setup('google')
    const client = form.querySelector<HTMLInputElement>('input:not([type])')!
    await fill(client, 'recovery-draft-client-id')
    expect(button('Save Google setup').disabled).toBe(true)
    await act(async () =>
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    )
    expect(api.connect).not.toHaveBeenCalled()
    expect(api.configure).not.toHaveBeenCalled()

    snapshot.storageError = undefined
    await click(button('Retry'))
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.textContent).toContain('No accounts connected yet.')
    expect(button('Connect Google').disabled).toBe(false)
    expect(button('Save Google setup').disabled).toBe(false)
    expect(client.value).toBe('recovery-draft-client-id')
  })

  it('preserves a setup draft when account changes arrive and shows setup-needed providers', async () => {
    snapshot.providers = []
    await render()
    expect(setup('google').closest('details')?.open).toBe(true)
    expect(host.textContent).toContain('Provider setup needed')
    expect(button('Connect Google').disabled).toBe(true)
    expect(setup('google').closest('details')?.querySelector('summary')?.textContent).toContain(
      'Set up Google',
    )
    const client = setup('google').querySelector<HTMLInputElement>('input:not([type])')!
    await fill(client, 'unsaved-public-id')
    snapshot.accounts = [account({ status: 'reconnect-required' })]
    await act(async () => emit())
    expect(client.value).toBe('unsaved-public-id')
    expect(saved('google-first').textContent).toContain('Sign in again')
  })
})
