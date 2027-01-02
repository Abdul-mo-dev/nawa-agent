import { useEffect, useRef, useState } from 'react'
import type { Lang } from '@nawa/i18n'
import { CHAT_LABELS } from './ChatMessageActions'
import { FluentIcon } from './fluent-icons'

const storageKey = 'nawa.history.pinned'
const changeEvent = 'nawa:history-pins'
function readPins(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (Array.isArray(saved)) return new Set(saved.filter((key) => typeof key === 'string'))
  } catch {
    /* Private storage may be unavailable. */
  }
  return new Set()
}

export function useChatPins() {
  const [pins, setPins] = useState(readPins)
  useEffect(() => {
    const refresh = () => setPins(readPins())
    const storage = (event: StorageEvent) => {
      if (event.key === storageKey) refresh()
    }
    window.addEventListener(changeEvent, refresh)
    window.addEventListener('storage', storage)
    return () => {
      window.removeEventListener(changeEvent, refresh)
      window.removeEventListener('storage', storage)
    }
  }, [])
  const togglePin = (key: string) => {
    const next = new Set(pins)
    if (!next.delete(key)) next.add(key)
    setPins(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify([...next]))
      window.dispatchEvent(new Event(changeEvent))
    } catch {
      /* Keep session pins. */
    }
  }
  return { pins, togglePin }
}

export function useConversationActions({
  lang,
  pinKey,
  title,
  disabled,
  archived,
  rename,
  archive,
  trash,
}: {
  lang: Lang
  pinKey: string
  title: string
  disabled?: boolean
  archived: boolean
  rename: (title: string) => void
  archive: () => void
  trash: () => void
}) {
  const { pins, togglePin } = useChatPins()
  const labels = CHAT_LABELS[lang]
  const dialog = useRef<HTMLDialogElement>(null)
  const [action, setAction] = useState<'rename' | 'trash' | null>(null)
  const editing = action === 'rename'
  const [name, setName] = useState('')
  const pinned = pins.has(pinKey)
  const star = {
    en: ['Star conversation', 'Unstar conversation'],
    ja: ['スターを付ける', 'スターを外す'],
    ar: ['تمييز المحادثة بنجمة', 'إزالة النجمة'],
  }[lang]
  useEffect(() => setAction(null), [pinKey])
  useEffect(() => {
    if (action) dialog.current?.showModal()
  }, [action])
  const open = (edit: boolean) => {
    setName(title)
    setAction(edit ? 'rename' : 'trash')
  }
  const menuItems = (
    <>
      <button role="menuitem" type="button" disabled={disabled} onClick={() => open(true)}>
        <FluentIcon name="Edit" size={16} />
        {labels.rename}
      </button>
      <button role="menuitem" type="button" onClick={() => togglePin(pinKey)}>
        <FluentIcon name="Star" size={16} />
        {star[pinned ? 1 : 0]}
      </button>
      <button role="menuitem" type="button" disabled={disabled} onClick={archive}>
        <FluentIcon name="Folder" size={16} />
        {archived ? labels.restore : labels.archive}
      </button>
      <button role="menuitem" type="button" disabled={disabled} onClick={() => open(false)}>
        <FluentIcon name="Delete" size={16} />
        {labels.trash}
      </button>
    </>
  )
  const prompt = action && (
    <dialog
      onClose={() => setAction(null)}
      className="nawa-conversation-prompt"
      ref={dialog}
      aria-label={editing ? labels.rename : labels.trash}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (disabled || (editing && !name.trim())) return
          dialog.current?.close()
          if (editing) rename(name.trim())
          else trash()
        }}
      >
        {editing ? (
          <label>
            {labels.title}
            <input maxLength={200} value={name} onChange={(event) => setName(event.target.value)} />
          </label>
        ) : (
          <p>
            {labels.trash} · <bdi>{title}</bdi>?
          </p>
        )}
        <div>
          <button type="button" onClick={() => dialog.current?.close()}>
            {labels.cancel}
          </button>
          <button type="submit" disabled={disabled || (editing && !name.trim())}>
            {editing ? labels.saveTitle : labels.trash}
          </button>
        </div>
      </form>
    </dialog>
  )
  return { pins, menuItems, prompt }
}
