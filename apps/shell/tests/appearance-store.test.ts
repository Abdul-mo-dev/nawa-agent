import { describe, expect, it, vi } from 'vitest'
import {
  createAppearanceStore,
  type AppearanceBridge,
} from '../src/renderer/src/appearance/appearance-store'
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  mergeAppearancePreferences,
  type AppearancePreferences,
} from '../src/shared/appearance-preferences'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
const defaults = () => ({ ...DEFAULT_APPEARANCE_PREFERENCES })

function fixture(initialRead: Promise<AppearancePreferences> = Promise.resolve(defaults())) {
  const changes = new Set<(preferences: AppearancePreferences) => void>()
  const writes: {
    patch: Partial<AppearancePreferences>
    result: ReturnType<typeof deferred<AppearancePreferences>>
  }[] = []
  const bridge = {
    getAppearancePreferences: vi.fn(() => initialRead),
    setAppearancePreferences: vi.fn((patch: Partial<AppearancePreferences>) => {
      const result = deferred<AppearancePreferences>()
      writes.push({ patch, result })
      return result.promise
    }),
    onAppearancePreferencesChanged: vi.fn(
      (listener: (preferences: AppearancePreferences) => void) => {
        changes.add(listener)
        return () => changes.delete(listener)
      },
    ),
  } satisfies AppearanceBridge
  const store = createAppearanceStore(bridge)
  const emit = (preferences: AppearancePreferences) => {
    for (const listener of changes) listener(preferences)
  }
  return { store, bridge, writes, emit, changes }
}

describe('shared appearance store', () => {
  it('previews changes immediately and serializes writes while preserving every queued choice', async () => {
    const { store, bridge, writes } = fixture()
    await store.initialize()
    const listener = vi.fn()
    store.subscribe(listener)

    const first = store.update({ pattern: 'floral' })
    expect(store.getSnapshot()).toEqual({ ...defaults(), pattern: 'floral' })
    const second = store.update({ intensity: 'strong', sidebar: true })
    expect(store.getSnapshot()).toEqual({
      ...defaults(),
      pattern: 'floral',
      intensity: 'strong',
      sidebar: true,
    })
    expect(listener).toHaveBeenCalledTimes(2)
    await settle()
    expect(bridge.setAppearancePreferences).toHaveBeenCalledTimes(1)
    expect(writes[0].patch).toEqual({ pattern: 'floral' })

    const firstSaved = mergeAppearancePreferences(defaults(), writes[0].patch)
    writes[0].result.resolve(firstSaved)
    await expect(first).resolves.toEqual(firstSaved)
    await settle()
    expect(bridge.setAppearancePreferences).toHaveBeenCalledTimes(2)
    expect(writes[1].patch).toEqual({ intensity: 'strong', sidebar: true })
    expect(store.getSnapshot()).toEqual({ ...firstSaved, intensity: 'strong', sidebar: true })

    const secondSaved = mergeAppearancePreferences(firstSaved, writes[1].patch)
    writes[1].result.resolve(secondSaved)
    await expect(second).resolves.toEqual(secondSaved)
    expect(store.getSnapshot()).toEqual(secondSaved)
    // Confirmation causes no extra render when the optimistic snapshot is already correct.
    expect(listener).toHaveBeenCalledTimes(2)
    store.dispose()
  })

  it('rolls back only the failed patch and still persists queued changes', async () => {
    const { store, bridge, writes } = fixture()
    await store.initialize()
    const failed = store.update({ pattern: 'floral', color: 'neutral' })
    const failedExpectation = expect(failed).rejects.toThrow('Disk full')
    const following = store.update({ intensity: 'balanced', sidebar: true })
    await settle()
    writes[0].result.reject(new Error('Disk full'))
    await failedExpectation
    await settle()
    expect(bridge.setAppearancePreferences).toHaveBeenCalledTimes(2)
    expect(store.getSnapshot()).toEqual({ ...defaults(), intensity: 'balanced', sidebar: true })
    expect(writes[1].patch).toEqual({ intensity: 'balanced', sidebar: true })
    const saved = mergeAppearancePreferences(defaults(), writes[1].patch)
    writes[1].result.resolve(saved)
    await expect(following).resolves.toEqual(saved)
    expect(store.getSnapshot()).toEqual(saved)
    store.dispose()
  })

  it('subscribes before reading and does not replace a newer broadcast with a slow initial read', async () => {
    const read = deferred<AppearancePreferences>()
    const { store, bridge, emit } = fixture(read.promise)
    const ready = store.initialize()
    expect(bridge.onAppearancePreferencesChanged).toHaveBeenCalledTimes(1)
    expect(bridge.getAppearancePreferences).not.toHaveBeenCalled()
    await settle()
    const fromAnotherWindow = { ...defaults(), pattern: 'lattice', color: 'neutral' } as const
    emit(fromAnotherWindow)
    expect(store.getSnapshot()).toEqual(fromAnotherWindow)
    read.resolve({ ...defaults(), pattern: 'none' })
    await ready
    expect(store.getSnapshot()).toEqual(fromAnotherWindow)
    store.dispose()
  })

  it('preserves an immediate user edit while loading unrelated persisted preferences', async () => {
    const read = deferred<AppearancePreferences>()
    const { store, bridge, writes } = fixture(read.promise)
    const saving = store.update({ pattern: 'floral', chat: true })
    expect(store.getSnapshot()).toEqual({ ...defaults(), pattern: 'floral', chat: true })
    await settle()
    expect(bridge.setAppearancePreferences).not.toHaveBeenCalled()

    const persisted = {
      ...defaults(),
      pattern: 'none',
      intensity: 'strong',
      color: 'neutral',
      chat: false,
      sidebar: true,
    } as const
    read.resolve(persisted)
    await settle()
    expect(store.getSnapshot()).toEqual({ ...persisted, pattern: 'floral', chat: true })
    expect(writes).toHaveLength(1)
    const saved = mergeAppearancePreferences(persisted, writes[0].patch)
    writes[0].result.resolve(saved)
    await expect(saving).resolves.toEqual(saved)
    expect(store.getSnapshot()).toEqual(saved)
    store.dispose()
  })

  it('keeps the latest external broadcast when an older successful write response arrives later', async () => {
    const { store, emit, writes } = fixture()
    await store.initialize()
    const saving = store.update({ pattern: 'floral' })
    await settle()
    const ownSaved = { ...defaults(), pattern: 'floral' } as const
    // The main process broadcasts the durable value before replying to invoke.
    emit(ownSaved)
    const newerSaved = { ...ownSaved, pattern: 'lattice', color: 'neutral' } as const
    emit(newerSaved)
    // An unacknowledged local edit stays visible, while unrelated new fields sync.
    expect(store.getSnapshot()).toEqual({ ...newerSaved, pattern: 'floral' })
    writes[0].result.resolve(ownSaved)
    await expect(saving).resolves.toEqual(ownSaved)
    expect(store.getSnapshot()).toEqual(newerSaved)
    store.dispose()
  })

  it('syncs other windows without writing back and keeps pending local fields during the merge', async () => {
    const { store, bridge, emit, writes } = fixture()
    await store.initialize()
    const external = { ...defaults(), pattern: 'lattice', color: 'neutral', chat: false } as const
    emit(external)
    expect(store.getSnapshot()).toEqual(external)
    expect(bridge.setAppearancePreferences).not.toHaveBeenCalled()
    const saving = store.update({ intensity: 'strong' })
    await settle()
    const latest = { ...external, sidebar: true, directory: false }
    emit(latest)
    expect(store.getSnapshot()).toEqual({ ...latest, intensity: 'strong' })
    const ownSaved = { ...latest, intensity: 'strong' } as const
    emit(ownSaved)
    writes[0].result.resolve(ownSaved)
    await saving
    expect(store.getSnapshot()).toEqual(ownSaved)
    expect(bridge.setAppearancePreferences).toHaveBeenCalledTimes(1)
    store.dispose()
  })

  it('recovers from an initial read failure and allows later preference changes', async () => {
    const read = deferred<AppearancePreferences>()
    const { store, writes } = fixture(read.promise)
    const ready = store.initialize()
    read.reject(new Error('IPC temporarily unavailable'))
    await expect(ready).resolves.toBeUndefined()
    expect(store.getSnapshot()).toEqual(defaults())
    const saving = store.update({ pattern: 'none' })
    await settle()
    const saved = { ...defaults(), pattern: 'none' } as const
    writes[0].result.resolve(saved)
    await saving
    expect(store.getSnapshot()).toEqual(saved)
    store.dispose()
  })

  it('shares one initialization and detaches subscriptions when disposed', async () => {
    const { store, bridge, emit, changes } = fixture()
    await Promise.all([store.initialize(), store.initialize(), store.initialize()])
    expect(bridge.getAppearancePreferences).toHaveBeenCalledTimes(1)
    expect(changes.size).toBe(1)
    const listener = vi.fn(),
      unsubscribe = store.subscribe(listener)
    emit({ ...defaults(), pattern: 'floral' })
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    emit({ ...defaults(), pattern: 'none' })
    expect(listener).toHaveBeenCalledTimes(1)
    store.dispose()
    expect(changes.size).toBe(0)
    emit({ ...defaults(), pattern: 'lattice' })
    expect(store.getSnapshot()).toEqual(defaults())
  })
})
