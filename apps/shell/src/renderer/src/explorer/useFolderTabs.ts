import { useCallback, useRef, useState, type SetStateAction } from 'react'
import type { Navigation, Preferences } from './model'

interface FolderTab {
  id: string
  history: Navigation
  search: string
  preferences: Preferences
  detailsVisible: boolean
}

export function useFolderTabs(initialPreferences: () => Preferences) {
  const sequence = useRef(1)
  const [tabs, setTabs] = useState<FolderTab[]>(() => [
    {
      id: 'folder-1',
      history: { entries: [{ kind: 'home' }], index: 0 },
      search: '',
      preferences: initialPreferences(),
      detailsVisible: false,
    },
  ])
  const [activeId, setActiveId] = useState('folder-1')
  const active = tabs.find((tab) => tab.id === activeId) ?? tabs[0]
  const update = useCallback(
    <K extends 'history' | 'search' | 'preferences' | 'detailsVisible'>(
      key: K,
      value: SetStateAction<FolderTab[K]>,
    ) => {
      setTabs((current) =>
        current.map((tab) =>
          tab.id === activeId
            ? {
                ...tab,
                [key]:
                  typeof value === 'function'
                    ? (value as (previous: FolderTab[K]) => FolderTab[K])(tab[key])
                    : value,
              }
            : tab,
        ),
      )
    },
    [activeId],
  )
  const setHistory = useCallback(
    (value: SetStateAction<Navigation>) => update('history', value),
    [update],
  )
  const setSearch = useCallback(
    (value: SetStateAction<string>) => update('search', value),
    [update],
  )
  const setPreferences = useCallback(
    (value: SetStateAction<Preferences>) => {
      setTabs((current) => {
        const selected = current.find((tab) => tab.id === activeId) ?? current[0]
        const preferences = typeof value === 'function' ? value(selected.preferences) : value
        return current.map((tab) => ({
          ...tab,
          preferences:
            tab.id === selected.id
              ? preferences
              : {
                  ...tab.preferences,
                  navigationWidth: preferences.navigationWidth,
                  inspectorWidth: preferences.inspectorWidth,
                },
        }))
      })
    },
    [activeId],
  )
  const add = () => {
    const id = `folder-${++sequence.current}`
    setTabs((current) => [
      ...current,
      {
        id,
        history: { entries: [{ kind: 'home' }], index: 0 },
        search: '',
        preferences: active.preferences,
        detailsVisible: active.detailsVisible,
      },
    ])
    setActiveId(id)
  }
  const close = (id: string) => {
    if (tabs.length === 1) return
    const index = tabs.findIndex((tab) => tab.id === id)
    if (id === activeId) setActiveId(tabs[index + 1]?.id ?? tabs[index - 1].id)
    setTabs((current) => current.filter((tab) => tab.id !== id))
  }
  const toggleDetails = () => update('detailsVisible', (visible) => !visible)
  return {
    toggleDetails,
    tabs,
    active,
    select: setActiveId,
    add,
    close,
    setHistory,
    setSearch,
    setPreferences,
  }
}
