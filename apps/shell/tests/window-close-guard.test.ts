import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The shell window's unsaved-changes guard
 * (src/main/window-close-guard.ts): the clean fast path, the per-app prompt
 * walk, the in-flight debounce and its release. The fake tab manager provides
 * close candidates and results. TabManager's editor dispatch is tested separately.
 */

const resetSheetsShuttingDown = vi.fn()

vi.mock('../../sheets/src/main/sheets-main', () => ({
  resetSheetsShuttingDown: (...args: unknown[]) => resetSheetsShuttingDown(...(args as [])),
}))

/**
 * The three members the guard uses off a BrowserWindow, with Electron's close
 * contract intact: a close request is cancelled only by preventDefault, and
 * the programmatic win.close() re-enters the same handler.
 */
class FakeWindow {
  destroyed = false
  closeCalls = 0
  handlers = new Map<string, (...args: never[]) => void>()

  on = (event: string, fn: (...args: never[]) => void): void => {
    this.handlers.set(event, fn)
  }

  isDestroyed = (): boolean => this.destroyed

  close = (): void => {
    this.closeCalls += 1
    this.requestClose()
  }

  destroy = (): void => {
    this.destroyed = true
  }

  /** one close request (⌘Q, the red button, a program): true when cancelled */
  requestClose = (): boolean => {
    let prevented = false
    const event = {
      preventDefault: (): void => {
        prevented = true
      },
    }
    this.handlers.get('close')?.(event as never)
    if (!prevented) this.destroy()
    return prevented
  }
}

function fakeManager(candidates: string[] = []) {
  return {
    windowCloseCandidates: vi.fn(() => candidates),
    confirmTabClose: vi.fn(async (_tabId: string) => true),
  }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

let install: typeof import('../src/main/window-close-guard').installShellCloseGuard
let consoleError: ReturnType<typeof vi.spyOn>

beforeEach(async () => {
  vi.clearAllMocks()
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
  install = (await import('../src/main/window-close-guard')).installShellCloseGuard
})

afterEach(() => {
  consoleError.mockRestore()
})

describe('clean fast path', () => {
  it('lets an all-clean close through without cancelling it', () => {
    const win = new FakeWindow()
    install(win as never, fakeManager() as never)
    // nothing dirty: the close event must not be cancelled — ⌘Q is still in
    // flight, and cancelling it would leave the app running with no window
    expect(win.requestClose()).toBe(false)
    expect(win.destroyed).toBe(true)
    // it closed through the original event, not through a re-issued win.close()
    expect(win.closeCalls).toBe(0)
  })
})

describe('dirty close', () => {
  it('cancels the close and asks the owning family, keeping the window on cancel', async () => {
    const win = new FakeWindow()
    const manager = fakeManager(['sheets-1', 'second'])
    manager.confirmTabClose.mockResolvedValueOnce(false)
    install(win as never, manager as never)
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(manager.confirmTabClose.mock.calls).toEqual([['sheets-1']])
    // a denied close vetoes the quit that was in flight, so the sheets guard
    // has to prompt again on the next close
    expect(resetSheetsShuttingDown).toHaveBeenCalled()
    expect(win.destroyed).toBe(false)
  })

  it('closes the window once every dirty family has confirmed', async () => {
    const win = new FakeWindow()
    const manager = fakeManager(['p', 'm', 'h', 's', 'd'])
    install(win as never, manager as never)
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(manager.confirmTabClose.mock.calls).toEqual([['p'], ['m'], ['h'], ['s'], ['d']])
    expect(win.destroyed).toBe(true)
    expect(win.closeCalls).toBe(1)
  })
})

describe('in-flight debounce', () => {
  it('a second close while the prompt is open is cancelled and never re-prompts', async () => {
    let answer: (value: boolean) => void = () => {}
    const manager = fakeManager(['sheets-1'])
    manager.confirmTabClose.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        answer = resolve
      }),
    )
    const win = new FakeWindow()
    install(win as never, manager as never)
    expect(win.requestClose()).toBe(true)
    // the prompt dialog is still open: the retry must not stack on top of it
    manager.windowCloseCandidates.mockReturnValueOnce([])
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(manager.windowCloseCandidates).toHaveBeenCalledTimes(1)
    expect(manager.confirmTabClose).toHaveBeenCalledTimes(1)
    expect(win.destroyed).toBe(false)
    answer(false)
    await flush()
  })
})

describe('failure in the prompt chain', () => {
  it('releases the in-flight flag so the window stays closable', async () => {
    const win = new FakeWindow()
    const manager = fakeManager(['sheets-1'])
    manager.confirmTabClose.mockRejectedValueOnce(new Error('renderer went away'))
    install(win as never, manager as never)
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(consoleError).toHaveBeenCalled()
    expect(win.destroyed).toBe(false)
    expect(resetSheetsShuttingDown).toHaveBeenCalled()
    // the flag was released, so a later close prompts again instead of being
    // swallowed by the debounce
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(manager.confirmTabClose).toHaveBeenCalledTimes(2)
  })
})
