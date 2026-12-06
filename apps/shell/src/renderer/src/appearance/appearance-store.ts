import { useEffect, useSyncExternalStore } from 'react'
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  mergeAppearancePreferences,
  normalizeAppearancePreferences,
  sameAppearancePreferences,
  type AppearancePreferences,
} from '../../../shared/appearance-preferences'

export interface AppearanceBridge {
  getAppearancePreferences(): Promise<AppearancePreferences>
  setAppearancePreferences(patch: Partial<AppearancePreferences>): Promise<AppearancePreferences>
  onAppearancePreferencesChanged(handler: (preferences: AppearancePreferences) => void): () => void
}

/** One renderer store keeps previews and every mounted chat mode in sync. */
export function createAppearanceStore(bridge: AppearanceBridge) {
  let confirmed = { ...DEFAULT_APPEARANCE_PREFERENCES }
  let snapshot = confirmed
  let initialization: Promise<void> | undefined
  let unsubscribe: (() => void) | undefined
  let eventVersion = 0
  let generation = 0
  let draining = false
  const listeners = new Set<() => void>()
  const pending: {
    patch: Partial<AppearancePreferences>
    resolve: (preferences: AppearancePreferences) => void
    reject: (error: unknown) => void
  }[] = []

  const publish = () => {
    const next = pending.reduce(
      (preferences, operation) => mergeAppearancePreferences(preferences, operation.patch),
      confirmed,
    )
    if (sameAppearancePreferences(snapshot, next)) return
    snapshot = next
    listeners.forEach((listener) => listener())
  }

  const initialize = () => {
    if (initialization) return initialization
    const currentGeneration = generation
    // Subscribe before reading: a slow initial read must not overwrite a newer event.
    unsubscribe = bridge.onAppearancePreferencesChanged((preferences) => {
      if (currentGeneration !== generation) return
      eventVersion += 1
      confirmed = normalizeAppearancePreferences(preferences)
      publish()
    })
    const readVersion = eventVersion
    initialization = Promise.resolve()
      .then(() => bridge.getAppearancePreferences())
      .then((preferences) => {
        if (generation !== currentGeneration || eventVersion !== readVersion) return
        confirmed = normalizeAppearancePreferences(preferences)
        publish()
      })
      // An unreadable preference must not prevent the workspace from opening.
      .catch(() => {})
    return initialization
  }

  const drain = async () => {
    if (draining) return
    draining = true
    await initialize()
    while (pending.length) {
      const operation = pending[0]
      const writeVersion = eventVersion
      try {
        const saved = normalizeAppearancePreferences(
          await bridge.setAppearancePreferences(operation.patch),
        )
        // Broadcasts can include an even newer change from another shell window.
        if (eventVersion === writeVersion) confirmed = saved
        pending.shift()
        publish()
        operation.resolve(saved)
      } catch (error) {
        pending.shift()
        publish()
        operation.reject(error)
      }
    }
    draining = false
  }

  return {
    initialize,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    update(patch: Partial<AppearancePreferences>): Promise<AppearancePreferences> {
      return new Promise((resolve, reject) => {
        pending.push({ patch: { ...patch }, resolve, reject })
        publish()
        void drain()
      })
    },
    dispose() {
      generation += 1
      unsubscribe?.()
      unsubscribe = undefined
      initialization = undefined
      eventVersion = 0
      confirmed = { ...DEFAULT_APPEARANCE_PREFERENCES }
      publish()
    },
  }
}

export const appearanceStore = createAppearanceStore({
  getAppearancePreferences: () =>
    window.aiOffice?.getAppearancePreferences?.() ??
    Promise.resolve({ ...DEFAULT_APPEARANCE_PREFERENCES }),
  setAppearancePreferences: (patch) => {
    if (!window.aiOffice?.setAppearancePreferences) {
      return Promise.reject(new Error('Appearance settings are unavailable.'))
    }
    return window.aiOffice.setAppearancePreferences(patch)
  },
  onAppearancePreferencesChanged: (handler) =>
    window.aiOffice?.onAppearancePreferencesChanged?.(handler) ?? (() => {}),
})

export const initializeAppearancePreferences = appearanceStore.initialize
export const updateAppearancePreferences = appearanceStore.update

export function useAppearancePreferences() {
  const preferences = useSyncExternalStore(
    appearanceStore.subscribe,
    appearanceStore.getSnapshot,
    () => DEFAULT_APPEARANCE_PREFERENCES,
  )
  useEffect(() => {
    void initializeAppearancePreferences()
  }, [])
  return preferences
}
