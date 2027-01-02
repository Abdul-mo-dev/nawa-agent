/**
 * @vitest-environment jsdom
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Onboarding } from '../src/renderer/src/Onboarding'
import { LocaleProvider } from '../src/renderer/src/locale'

const actEnvironment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean
}
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

function renderOnboarding(onDone: () => Promise<boolean>, lang: 'en' | 'ja' | 'ar' = 'en'): void {
  act(() => {
    root.render(
      createElement(
        LocaleProvider,
        { initial: lang, key: lang },
        createElement(Onboarding, { onDone }),
      ),
    )
  })
}

async function click(selector: string): Promise<void> {
  const button = host.querySelector<HTMLButtonElement>(selector)
  expect(button).not.toBeNull()
  await act(async () => {
    button!.click()
    await Promise.resolve()
  })
}

describe('analytics consent in onboarding', () => {
  it('shows the same Nawa logo in every display language on the first slide', () => {
    const sources = (['en', 'ja', 'ar'] as const).map((lang) => {
      renderOnboarding(
        vi.fn(async () => true),
        lang,
      )
      const logo = host.querySelector<HTMLImageElement>('.onb-art-logo')
      expect(logo).not.toBeNull()
      return logo!.getAttribute('src') ?? ''
    })
    expect(sources.every(Boolean)).toBe(true)
    expect(new Set(sources).size).toBe(1)
  })

  it('explains default-on analytics without an onboarding control', async () => {
    renderOnboarding(vi.fn(async () => true))
    await click('.onb-next')
    await click('.onb-next')
    expect(host.querySelector('.onb-skip')).toBeNull()
    expect(host.querySelector('[role="switch"]')).toBeNull()
    expect(host.textContent).toContain('Enabled by default')
    expect(host.textContent).toContain('Settings → General')
  })

  it('lets Skip and Escape finish without changing analytics', async () => {
    const onDone = vi.fn(async () => true)
    renderOnboarding(onDone)

    await click('.onb-skip')
    expect(onDone).toHaveBeenLastCalledWith()

    onDone.mockClear()
    await act(async () => {
      host.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true }))
      await Promise.resolve()
    })
    expect(onDone).toHaveBeenLastCalledWith()
  })

  it('explains a failed save and lets the user retry', async () => {
    const onDone = vi.fn(async () => true).mockResolvedValueOnce(false)
    renderOnboarding(onDone)
    await click('.onb-skip')
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/try again/)
    await click('.onb-skip')
    expect(onDone).toHaveBeenCalledTimes(2)
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('finishes the final slide without an analytics choice', async () => {
    const onDone = vi.fn(async () => true)
    renderOnboarding(onDone)

    await click('.onb-next')
    await click('.onb-next')
    await click('.onb-next')
    expect(onDone).toHaveBeenCalledWith()
  })
})
