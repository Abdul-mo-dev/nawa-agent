/** @vitest-environment jsdom */
import { act, createElement, useImperativeHandle } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingsModalProps } from '../src/renderer/src/SettingsModal'
import type {
  SettingsWindowApi,
  SettingsTarget,
  SettingsCloseRequest,
} from '../src/shared/settings-window-api'
import { SettingsWindow } from '../src/renderer/src/SettingsWindow'
import { LocaleProvider, useI18n } from '../src/renderer/src/locale'
import type { HomeApi } from '../src/shared/home-api'

const view = vi.hoisted(() => ({ props: null as SettingsModalProps | null, guard: vi.fn() }))
vi.mock('../src/renderer/src/SettingsModal', () => ({
  SettingsModal: (props: SettingsModalProps) => {
    view.props = props
    useImperativeHandle(props.closeRequestRef, () => view.guard)
    return createElement('div', {
      'data-target': props.target?.section,
      'data-block': props.target?.block,
    })
  },
}))

let root: Root
let host: HTMLDivElement
let api: SettingsWindowApi
let targetHandler: (target: SettingsTarget) => void
let closeHandler: (request: SettingsCloseRequest) => void
let languageHandler: (lang: 'en' | 'ja' | 'ar') => void

const render = async () =>
  act(async () => {
    root.render(createElement(LocaleProvider, { initial: 'en' }, createElement(SettingsWindow)))
  })

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  view.props = null
  view.guard.mockReset()
  window.history.replaceState(null, '', '/#settings')
  window.aiOffice = {
    onLanguageChanged: (handler) => {
      languageHandler = handler
      return () => {}
    },
  } as HomeApi
  api = {
    open: vi.fn(async () => {}),
    getState: vi.fn(async () => ({ target: { section: 'general' } })),
    updateState: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    cancelClose: vi.fn(async () => {}),
    onTarget: vi.fn((handler) => {
      targetHandler = handler
      return vi.fn()
    }),
    onCloseRequested: vi.fn((handler) => {
      closeHandler = handler
      return vi.fn()
    }),
  }
  window.nawaSettingsWindow = api
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  delete window.nawaSettingsWindow
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('dedicated Settings renderer', () => {
  it('waits for native state and preserves a newer target received during startup', async () => {
    let resolve!: (value: { target: SettingsTarget }) => void
    vi.mocked(api.getState).mockReturnValue(
      new Promise((done) => {
        resolve = done
      }),
    )
    await render()
    expect(host.textContent).toContain('Opening Settings')
    expect(view.props).toBeNull()
    await act(async () => {
      targetHandler({ section: 'aiMedia', block: 'rerank' })
      resolve({ target: { section: 'general' } })
    })
    expect(host.querySelector('[data-target="aiMedia"][data-block="rerank"]')).not.toBeNull()
    expect(view.props?.presentation).toBe('window')
  })

  it('runs the form guard for native close and carries only the current request through confirmation', async () => {
    await render()
    act(() => closeHandler({ id: 8, reason: 'quit' }))
    expect(view.guard).toHaveBeenCalledOnce()
    await act(async () => view.props!.onCloseCancelled!())
    expect(api.cancelClose).toHaveBeenCalledWith(8)
    act(() => closeHandler({ id: 9, reason: 'close' }))
    await act(async () => view.props!.onClose())
    expect(api.close).toHaveBeenCalledWith(9)
  })

  it('does not reuse a cancelled Quit request for a later manual close', async () => {
    await render()
    act(() => closeHandler({ id: 11, reason: 'quit' }))
    await act(async () => view.props!.onCloseCancelled!())
    await act(async () => view.props!.onClose())
    expect(api.close).toHaveBeenCalledWith(undefined)
  })

  it('protects reloads while edits are unsaved and allows a confirmed close', async () => {
    await render()
    await act(async () =>
      view.props!.onStateChange!({ busy: false, dirty: true, section: 'connections' }),
    )
    expect(api.updateState).toHaveBeenCalledWith({
      busy: false,
      dirty: true,
      section: 'connections',
    })
    const attempt = new Event('beforeunload', { cancelable: true })
    act(() => window.dispatchEvent(attempt))
    expect(attempt.defaultPrevented).toBe(true)
    expect(view.guard).toHaveBeenCalledOnce()
    await act(async () => view.props!.onClose())
    const confirmed = new Event('beforeunload', { cancelable: true })
    act(() => window.dispatchEvent(confirmed))
    expect(confirmed.defaultPrevented).toBe(false)
  })

  it('keeps failed closes protected and retries through the form guard', async () => {
    vi.mocked(api.close).mockRejectedValue(new Error('operation running'))
    await render()
    await act(async () =>
      view.props!.onStateChange!({ busy: true, dirty: false, section: 'connections' }),
    )
    act(() => closeHandler({ id: 13, reason: 'close' }))
    await act(async () => view.props!.onClose())
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Settings could not close')
    expect(api.cancelClose).toHaveBeenCalledWith(13)
    const attempt = new Event('beforeunload', { cancelable: true })
    act(() => window.dispatchEvent(attempt))
    expect(attempt.defaultPrevented).toBe(true)
    act(() => host.querySelector('button')!.click())
    expect(view.guard).toHaveBeenCalledTimes(3)
  })

  it('can retry failed bootstrap without mounting an unusable form', async () => {
    vi.mocked(api.getState).mockRejectedValueOnce(new Error('not ready'))
    await render()
    expect(view.props).toBeNull()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('could not finish opening')
    await act(async () => host.querySelector('button')!.click())
    expect(host.querySelector('[data-target="general"]')).not.toBeNull()
    expect(api.getState).toHaveBeenCalledTimes(2)
  })

  it('accepts browser deep links only from its same-origin opener', async () => {
    delete window.nawaSettingsWindow
    const opener = { postMessage: vi.fn() }
    Object.defineProperty(window, 'opener', { configurable: true, value: opener })
    await render()
    expect(opener.postMessage).toHaveBeenCalledWith(
      { type: 'nawa:settings-ready' },
      location.origin,
    )
    const send = (origin: string, source: unknown, target: unknown) =>
      act(() =>
        window.dispatchEvent(
          new MessageEvent('message', {
            origin,
            source: source as Window,
            data: { type: 'nawa:settings-target', target },
          }),
        ),
      )
    send('https://example.invalid', opener, { section: 'about' })
    send(location.origin, {}, { section: 'connections' })
    send(location.origin, opener, { section: 'aiModel', block: 'rerank' })
    expect(host.querySelector('[data-target="general"]')).not.toBeNull()
    send(location.origin, opener, { section: 'connections' })
    expect(host.querySelector('[data-target="connections"]')).not.toBeNull()
    Object.defineProperty(window, 'opener', { configurable: true, value: null })
  })

  it('updates the locale and direction when another window saves a language', async () => {
    function ReadLocale() {
      const { lang } = useI18n()
      return createElement('p', null, lang)
    }
    await act(async () =>
      root.render(createElement(LocaleProvider, { initial: 'en' }, createElement(ReadLocale))),
    )
    act(() => languageHandler('ar'))
    expect(host.textContent).toBe('ar')
    expect(document.documentElement.dir).toBe('rtl')
    act(() => languageHandler('ja'))
    expect(host.textContent).toBe('ja')
    expect(document.documentElement.lang).toBe('ja-JP')
    expect(document.documentElement.dir).toBe('ltr')
  })
})
