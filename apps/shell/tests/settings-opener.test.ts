/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SettingsTarget } from '../src/shared/settings-window-api'

let opener: typeof import('../src/renderer/src/settings-opener')
let listen: ReturnType<typeof vi.spyOn>
const initialUrl = window.location.href

beforeEach(async () => {
  vi.resetModules()
  vi.stubGlobal('nawaSettingsWindow', undefined)
  listen = vi.spyOn(window, 'addEventListener')
  opener = await import('../src/renderer/src/settings-opener')
})
afterEach(() => {
  for (const [type, handler] of listen.mock.calls)
    if (type === 'message') window.removeEventListener(type, handler as EventListener)
  window.history.replaceState({}, '', initialUrl)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function child() {
  const location = new URL('about:blank')
  Object.assign(location, {
    replace: vi.fn((next: string) => {
      location.href = next
    }),
  })
  return {
    closed: false,
    location,
    focus: vi.fn(),
    postMessage: vi.fn(),
  }
}
function ready(popup: ReturnType<typeof child>, origin = window.location.origin) {
  window.dispatchEvent(
    new MessageEvent('message', {
      origin,
      source: popup as unknown as Window,
      data: { type: 'nawa:settings-ready' },
    }),
  )
}

it('uses the native window and forwards the exact tab/block without touching the browser', async () => {
  const native = vi.fn(async () => {})
  vi.stubGlobal('nawaSettingsWindow', { open: native })
  const browser = vi.spyOn(window, 'open')
  await opener.openSettingsWindow()
  await opener.openSettingsWindow({ section: 'aiMedia', block: 'rerank' })
  expect(native.mock.calls).toEqual([[undefined], [{ section: 'aiMedia', block: 'rerank' }]])
  expect(browser).not.toHaveBeenCalled()
})

it('keeps native errors retryable without opening an unrelated browser surface', async () => {
  const native = vi
    .fn()
    .mockRejectedValueOnce(new Error('Window unavailable'))
    .mockResolvedValue(undefined)
  vi.stubGlobal('nawaSettingsWindow', { open: native })
  const browser = vi.spyOn(window, 'open')
  await expect(opener.openSettingsWindow({ section: 'connections' })).rejects.toThrow(
    'Window unavailable',
  )
  await opener.openSettingsWindow({ section: 'connections' })
  expect(browser).not.toHaveBeenCalled()
  expect(native).toHaveBeenCalledTimes(2)
})

it('rejects malformed deep links before either window bridge can receive them', async () => {
  const native = vi.fn(async () => {})
  vi.stubGlobal('nawaSettingsWindow', { open: native })
  for (const target of [
    { section: 'connections', block: 'rerank' },
    { section: 'unknown' },
    { section: 'general', url: 'https://another.example/' },
  ])
    await expect(opener.openSettingsWindow(target as SettingsTarget)).rejects.toThrow(
      'invalid-target',
    )
  expect(native).not.toHaveBeenCalled()
})

it('opens the same shell URL in a named popup with a hash-only deep link', async () => {
  window.history.replaceState({}, '', '/preview/index.html?lang=ar&fixture=1#old-route')
  const popup = child()
  const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
  await opener.openSettingsWindow({ section: 'aiMedia', block: 'rerank' })
  const [address, name] = open.mock.calls[0]
  expect(address).toBe('')
  const destination = popup.location
  expect(destination.origin).toBe(window.location.origin)
  expect(destination.pathname).toBe('/preview/index.html')
  expect(destination.search).toBe('?lang=ar&fixture=1')
  expect(destination.hash).toBe('#settings?section=aiMedia&block=rerank')
  expect(name).toBe('nawa-settings')
  expect(popup.focus).toHaveBeenCalledOnce()
})

it('recovers the named Settings window after the workspace reloads without navigating over its draft', async () => {
  const popup = child()
  const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
  await opener.openSettingsWindow({ section: 'knowledge' })
  ready(popup)
  const originalAddress = popup.location.href
  popup.postMessage.mockClear()
  vi.resetModules()
  opener = await import('../src/renderer/src/settings-opener')
  await opener.openSettingsWindow({ section: 'aiMedia', block: 'rerank' })
  expect(open).toHaveBeenCalledTimes(2)
  expect(open.mock.calls[1][0]).toBe('')
  expect(popup.location.href).toBe(originalAddress)
  expect(popup.postMessage).toHaveBeenCalledExactlyOnceWith(
    { type: 'nawa:settings-ready-request' },
    window.location.origin,
  )
  ready(popup)
  expect(popup.postMessage).toHaveBeenLastCalledWith(
    {
      type: 'nawa:settings-target',
      target: { section: 'aiMedia', block: 'rerank' },
    },
    window.location.origin,
  )
})

it('queues the latest deep link until the same-origin popup is ready, then reuses it without resetting drafts', async () => {
  const popup = child()
  const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
  await opener.openSettingsWindow({ section: 'aiModel' })
  await opener.openSettingsWindow({ section: 'knowledge' })
  await opener.openSettingsWindow({ section: 'aiMedia', block: 'rerank' })
  expect(open).toHaveBeenCalledOnce()
  expect(popup.postMessage).not.toHaveBeenCalled()
  ready(popup, 'https://unrelated.example')
  ready(child())
  expect(popup.postMessage).not.toHaveBeenCalled()
  ready(popup)
  expect(popup.postMessage).toHaveBeenLastCalledWith(
    {
      type: 'nawa:settings-target',
      target: { section: 'aiMedia', block: 'rerank' },
    },
    window.location.origin,
  )
  await opener.openSettingsWindow({ section: 'connections' })
  expect(popup.postMessage).toHaveBeenLastCalledWith(
    {
      type: 'nawa:settings-target',
      target: { section: 'connections' },
    },
    window.location.origin,
  )
  await opener.openSettingsWindow()
  expect(open).toHaveBeenCalledOnce()
  expect(popup.postMessage).toHaveBeenCalledTimes(2)
  expect(popup.focus).toHaveBeenCalledTimes(5)
})

it('reopens a closed or navigated-away popup without sending targets to its other page', async () => {
  const first = child(),
    second = child(),
    third = child()
  const open = vi
    .spyOn(window, 'open')
    .mockReturnValueOnce(first as unknown as Window)
    .mockReturnValueOnce(second as unknown as Window)
    .mockReturnValueOnce(third as unknown as Window)
  await opener.openSettingsWindow()
  ready(first)
  first.location = new URL('https://another.example/#settings')
  await opener.openSettingsWindow({ section: 'connections' })
  expect(first.postMessage).not.toHaveBeenCalled()
  ready(second)
  second.closed = true
  await opener.openSettingsWindow({ section: 'knowledge' })
  expect(second.postMessage).not.toHaveBeenCalled()
  expect(open).toHaveBeenCalledTimes(3)
})

it('provides localized popup-block guidance and opens normally after the user retries', async () => {
  const popup = child()
  const open = vi
    .spyOn(window, 'open')
    .mockReturnValueOnce(null)
    .mockReturnValueOnce(popup as unknown as Window)
  const error = await opener.openSettingsWindow().catch((cause: unknown) => cause)
  expect(opener.settingsWindowError(error, 'en')).toContain('Allow pop-ups')
  expect(opener.settingsWindowError(error, 'ja')).toContain('ポップアップを許可')
  expect(opener.settingsWindowError(error, 'ar')).toContain('اسمح بالنوافذ المنبثقة')
  await opener.openSettingsWindow()
  expect(open).toHaveBeenCalledTimes(2)
  expect(popup.focus).toHaveBeenCalledOnce()
})
