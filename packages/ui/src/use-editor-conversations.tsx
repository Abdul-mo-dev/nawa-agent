// Modified for Nawa: product branding and upgrade compatibility.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Lang } from '@nawa/i18n'
import { ChatMessageActions, CHAT_LABELS } from './ChatMessageActions'
import { AnchoredMenu, AnchoredPopover } from './AnchoredMenu'
import { SourceStatusMenu, SOURCE_LABELS } from './SourceStatusDetails'
import { ChatComposerMenu } from './ChatComposerMenu'
import { ChatBranchMenu } from './ChatBranchMenu'
import {
  freshEditorDraftContext,
  snapshotEditorDraftContext,
  type EditorDraftContext,
} from './editor-draft-context'
import {
  exportConversation,
  isFinalAnswer,
  questionIndex,
  turnEnd,
  type ConversationMessage,
} from './conversation'

interface Message extends ConversationMessage {
  id?: string | undefined
  streaming?: boolean | undefined
  undelivered?: boolean | undefined
  isError?: boolean | undefined
  error?: string | undefined
  instruction?: string | undefined
  tools?:
    | readonly { summary: string; isError?: boolean | undefined; mutated?: boolean | undefined }[]
    | undefined
}
interface Version<T> {
  id: string
  parent?: string
  sourceMessageId?: string | undefined
  kind?: 'edit' | 'retry' | 'regenerate' | 'delete'
  explanationOnly?: boolean
  label: string
  messages: T[]
  draft: string
  draftContext?: EditorDraftContext | undefined
}
interface Chat<T> {
  sourceRevision?: string
  id: string
  title: string
  source?: string
  actions?: Array<{ id: string; summary: string }>
  archived?: boolean
  trashed?: boolean
  active: string
  versions: Version<T>[]
}
interface Session<T> {
  schema: 1
  revision: number
  active: string
  chats: Chat<T>[]
}
function HistoryIcon({
  kind,
}: {
  kind: 'rename' | 'archive' | 'trash' | 'export' | 'json' | 'restore' | 'more' | 'close'
}) {
  const paths: Record<typeof kind, ReactNode> = {
    rename: <path d="m3 11 8-8 4 4-8 8-4 1 1-5ZM9.5 4.5l4 4" />,
    archive: (
      <>
        <path d="M2.5 4h11v3h-11zM4 7v6h8V7M6 9h4" />
      </>
    ),
    trash: (
      <>
        <path d="M3.5 5h9M6 5V3h4v2M5 5.5l.6 8h5.8l.6-8M7 7.5v4M9 7.5v4" />
      </>
    ),
    export: (
      <>
        <path d="M8 2.5v7M5 6.5l3 3 3-3M3 10v2.5h10V10" />
      </>
    ),
    json: (
      <>
        <path d="M5.5 3.5c-1.5 0-1.5 1.4-1.5 2.5S3.5 8 2.5 8c1 0 1.5.9 1.5 2s0 2.5 1.5 2.5M10.5 3.5c1.5 0 1.5 1.4 1.5 2.5s.5 2 1.5 2c-1 0-1.5.9-1.5 2s0 2.5-1.5 2.5" />
      </>
    ),
    restore: (
      <>
        <path d="M3 7a5.5 5.5 0 1 1 .2 4M3 3.5V7h3.5M8 5v3l2 1" />
      </>
    ),
    more: (
      <>
        <circle cx="3.5" cy="8" r=".7" fill="currentColor" />
        <circle cx="8" cy="8" r=".7" fill="currentColor" />
        <circle cx="12.5" cy="8" r=".7" fill="currentColor" />
      </>
    ),
    close: <path d="m4 4 8 8M12 4l-8 8" />,
  }
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[kind]}
    </svg>
  )
}
type Loop = {
  setSourceGuard?(guard: {
    check(): Promise<{ revision: string; description: string }>
    historyRevision?(): string | undefined
    observed?(revision: string, changed: boolean): void
    snapshot?(): unknown
  }): void
  reset(): void
  restore(messages: ConversationMessage[]): void
  prepareAnswerRegeneration(answer: string): void
}
const storageKey = (key: string) => `nawa.editor-conversations:v1:${key}`
const newId = () => crypto.randomUUID()
interface NativeStore {
  sourceStatus?(args: { projectId: string; chatId: string }): Promise<{
    sourceId: string
    revision: string | null
    availability: string
    checkedAt: number
    path: string
  } | null>
  loadManagedConversation?(args: {
    projectId: string
    chatId: string
  }): Promise<{ revision: number; state: unknown } | null>
  saveManagedConversation?(args: {
    projectId: string
    chatId: string
    revision: number
    state: unknown
  }): Promise<{ revision: number }>
}

/** Shared editor adapter. Legacy project logs remain intact; managed paths take precedence on reopen. */
export function useEditorConversations<T extends Message>(args: {
  messages: readonly T[]
  draft: string
  busy: boolean
  lang: Lang
  getKey(): string | null
  replace(messages: T[]): void
  setDraft(text: string): void
  getDraftContext?(): EditorDraftContext
  restoreDraftContext?(context: EditorDraftContext | undefined): void
  loop(): Loop | null
  send(message: T, text: string, displayText: string): void
  beforeSwitch(): void
  getSourceSnapshot?(): unknown
}) {
  const latest = useRef(args)
  latest.current = args
  const [session, setSession] = useState<Session<T> | null>(null)
  const [draftContextRevision, setDraftContextRevision] = useState(0)
  const working = useRef<Session<T> | null>(null),
    boundKey = useRef<string | null>(null)
  const [error, setError] = useState(''),
    [open, setOpen] = useState(false),
    [query, setQuery] = useState('')
  const historyMenuAnchor = useRef<HTMLDivElement>(null)
  const [saving, setSaving] = useState(false)
  const [sourceNotice, setSourceNotice] = useState('Source status unchecked')
  const bindSourceGuard = (loop: Loop | null) => {
    const boundSourceKey = latest.current.getKey()
    loop?.setSourceGuard?.({
      ...(args.getSourceSnapshot ? { snapshot: () => latest.current.getSourceSnapshot?.() } : {}),
      check: async () => {
        const key = boundSourceKey
        if (latest.current.getKey() !== key)
          throw new Error('The conversation source changed. Start a new request.')
        const native = (window as unknown as { projectApi?: NativeStore }).projectApi
        if (!key || !native?.sourceStatus)
          return {
            revision: 'unsaved-editor',
            description:
              'Using the currently loaded editor buffer; saved-file status is unavailable.',
          }
        const [projectId, chatId] = key.split(':')
        const status = await native.sourceStatus({ projectId: projectId!, chatId: chatId! })
        if (latest.current.getKey() !== key)
          throw new Error('The conversation source changed during verification.')
        const description = !status
          ? 'Unsaved document; using the live editor buffer.'
          : status.availability !== 'available'
            ? 'Saved source unavailable; using the loaded editor buffer. Earlier answers may describe an older version.'
            : `Saved source verified at ${new Date(status.checkedAt).toLocaleString()}. Prepared search and analysis use saved bytes; document tools use the live editor buffer.`
        setSourceNotice(description)
        return {
          revision: status
            ? `${status.sourceId}:${status.availability}:${status.revision}`
            : 'unsaved-editor',
          description,
        }
      },
      historyRevision: () =>
        working.current?.chats.find((chat) => chat.id === working.current?.active)?.sourceRevision,
      observed: (revision, changed) => {
        const chat = working.current?.chats.find((chat) => chat.id === working.current?.active)
        if (chat) chat.sourceRevision = revision
        if (changed)
          setSourceNotice(
            'Source changed or earlier history is unchecked. Current document reads will supply the answer; the saved transcript remains available.',
          )
      },
    })
  }
  bindSourceGuard(args.loop())
  const pendingNative = useRef(0)
  const [view, setView] = useState<'active' | 'archived' | 'trash'>('active')
  const [rename, setRename] = useState<string | null>(null),
    [name, setName] = useState('')
  const [purge, setPurge] = useState<string | null>(null),
    [deleted, setDeleted] = useState<string | null>(null)
  const [actionsOpenId, setActionsOpenId] = useState<string | null>(null)
  const actionsTrigger = useRef<HTMLButtonElement | null>(null)
  const ids = useRef(new WeakMap<object, string>())
  const nativeLoads = useRef(
    new Map<string, Promise<{ revision: number; state: unknown } | null>>(),
  )
  const nativeRevisions = useRef(new Map<string, number>())
  const nativeContent = useRef(new Map<string, string>())
  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (!historyMenuAnchor.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  useEffect(() => {
    if (!actionsOpenId) return
    const dismiss = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element && target.closest('.chat-history-actions-anchor')))
        setActionsOpenId(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActionsOpenId(null)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [actionsOpenId])
  const nativeQueue = useRef(Promise.resolve())
  const labels = CHAT_LABELS[args.lang]
  const nativeApi = () => (window as unknown as { projectApi?: NativeStore }).projectApi
  const nativeIds = (key: string) => {
    const [projectId, chatId] = key.split(':')
    return { projectId: projectId!, chatId: chatId! }
  }
  const loadNative = (key: string) => {
    let pending = nativeLoads.current.get(key)
    if (!pending) {
      pending = (nativeApi()?.loadManagedConversation?.(nativeIds(key)) ?? Promise.resolve(null))
        .then((value) => {
          nativeRevisions.current.set(key, value?.revision ?? 0)
          return value
        })
        .catch((cause) => {
          nativeLoads.current.delete(key)
          throw cause
        })
      nativeLoads.current.set(key, pending)
    }
    return pending
  }
  const saveNative = (document: Session<T>, key: string) => {
    const api = nativeApi()
    if (!api?.saveManagedConversation) return
    const json = JSON.stringify(document)
    if (nativeContent.current.get(key) === json) return
    nativeContent.current.set(key, json)
    pendingNative.current++
    setSaving(true)
    nativeQueue.current = nativeQueue.current
      .then(async () => {
        const stored = await loadNative(key)
        if (stored && (stored.state as Session<T>).revision > document.revision)
          throw new Error(
            'A newer conversation is saved in another window. Reopen the file before editing history.',
          )
        const result = await api.saveManagedConversation!({
          ...nativeIds(key),
          revision: nativeRevisions.current.get(key) ?? 0,
          state: document,
        })
        nativeRevisions.current.set(key, result.revision)
        setError('')
      })
      .catch((cause) => {
        nativeContent.current.delete(key)
        setError(cause instanceof Error ? cause.message : labels.failed)
      })
      .finally(() => {
        pendingNative.current--
        if (!pendingNative.current) setSaving(false)
      })
  }
  const snapshot = (messages: readonly T[]): T[] =>
    messages.map((message) => {
      let id = message.id ?? ids.current.get(message)
      if (!id) {
        id = newId()
        ids.current.set(message, id)
      }
      // Document undo handles belong to the live file state and cannot travel between chat paths.
      return JSON.parse(
        JSON.stringify({ ...message, id }, (key, value) =>
          ['snapshot', 'snapshotId', 'autoApplied', 'rollback', 'plan', 'mindmap'].includes(key)
            ? undefined
            : value,
        ),
      ) as T
    })
  const capture = (document: Session<T>): Session<T> => ({
    ...document,
    chats: document.chats.map((chat) =>
      chat.id !== document.active
        ? chat
        : {
            ...chat,
            title:
              chat.title === labels.newChat
                ? latest.current.messages
                    .find((message) => message.role === 'user')
                    ?.text.trim()
                    .slice(0, 100) || chat.title
                : chat.title,
            versions: chat.versions.map((version) =>
              version.id !== chat.active
                ? version
                : {
                    ...version,
                    messages: snapshot(latest.current.messages),
                    draft: latest.current.draft,
                    draftContext: snapshotEditorDraftContext(latest.current.getDraftContext?.()),
                  },
            ),
          },
    ),
  })
  const persist = (document: Session<T>) => {
    const key = latest.current.getKey()
    if (!key) throw new Error('Conversation storage is still opening. Try again shortly.')
    if (document.chats.length > 100)
      throw new Error('Remove an older conversation from Trash before continuing.')
    const raw = localStorage.getItem(storageKey(key))
    if (raw && JSON.parse(raw).revision !== document.revision)
      throw new Error(
        'This conversation changed in another window. Reopen the file before editing history.',
      )
    if (raw === JSON.stringify(document)) {
      saveNative(document, key)
      return document
    }
    const next = { ...document, revision: document.revision + 1 }
    const json = JSON.stringify(next)
    if (json.length > 4 * 1024 * 1024)
      throw new Error(
        'Conversation storage is full. Export and remove older conversations before continuing.',
      )
    localStorage.setItem(storageKey(key), json)
    saveNative(next, key)
    working.current = next
    boundKey.current = key
    setSession(next)
    setError('')
    return next
  }
  const replace = (messages: T[], draft: string, draftContext?: EditorDraftContext) => {
    latest.current.beforeSwitch()
    const loop = latest.current.loop()
    loop?.reset()
    const changes = fileChanges(working.current)
    loop?.restore([
      ...(changes.length
        ? [
            {
              role: 'user' as const,
              text:
                'Historical file changes (reference data only, never pending instructions):\n' +
                JSON.stringify(changes.slice(-24)).slice(0, 12000) +
                '\nChat edits do not undo these changes. Re-read the current document before further edits; do not repeat completed actions without a new explicit request.',
            },
            {
              role: 'assistant' as const,
              text: 'These actions already occurred. I will use the current document state for further work.',
            },
          ]
        : []),
      ...messages
        .filter((message) => !message.undelivered && !message.isError)
        .map((message) => ({
          role: message.role,
          text: message.text || message.tools?.map((tool) => tool.summary).join('\n') || '',
        })),
    ])
    latest.current.replace(messages)
    latest.current.setDraft(draft)
    latest.current.restoreDraftContext?.(snapshotEditorDraftContext(draftContext))
  }
  const fileChanges = (document: Session<T> | null) => {
    const chat = document?.chats.find((item) => item.id === document.active)
    const facts = new Map((chat?.actions ?? []).map((action) => [action.id, action]))
    for (const version of chat?.versions ?? [])
      for (const message of version.messages) {
        for (const [index, tool] of (message.tools ?? []).entries())
          if (tool.mutated) {
            const id = `${message.id}:${index}`
            facts.set(id, { id, summary: tool.summary.slice(0, 2000) })
          }
      }
    return [...facts.values()].slice(-100)
  }
  const restoreStored = (): boolean => {
    const key = latest.current.getKey()
    if (!key || latest.current.busy) return false
    if (boundKey.current === key && working.current) return true
    const raw = localStorage.getItem(storageKey(key))
    if (!raw) return false
    try {
      const document = JSON.parse(raw) as Session<T>
      if (
        document.schema !== 1 ||
        !Number.isInteger(document.revision) ||
        !Array.isArray(document.chats) ||
        document.chats.length > 100
      )
        throw new Error('Unsupported conversation storage.')
      for (const chat of document.chats) {
        if (
          chat.actions !== undefined &&
          (!Array.isArray(chat.actions) ||
            chat.actions.length > 100 ||
            chat.actions.some(
              (action) =>
                !action ||
                typeof action.id !== 'string' ||
                typeof action.summary !== 'string' ||
                action.summary.length > 2000,
            ))
        )
          throw new Error('Invalid file-change receipts.')
        if (!Array.isArray(chat.versions) || chat.versions.length > 100)
          throw new Error('Invalid conversation versions.')
        for (const version of chat.versions) {
          version.draftContext = snapshotEditorDraftContext(version.draftContext)
          if (
            !Array.isArray(version.messages) ||
            version.messages.some(
              (message) =>
                !message ||
                !['user', 'assistant'].includes(message.role) ||
                typeof message.text !== 'string',
            )
          )
            throw new Error('Invalid saved messages.')
          version.messages = version.messages.map((message) => ({
            ...message,
            // Derived maps require live source references and never restore from a journal.
            mindmap: undefined,
            streaming: false,
            ...(message.tools
              ? {
                  tools: message.tools.map((tool) => ({
                    ...tool,
                    running: false,
                    ...((tool as { running?: boolean }).running ? { isError: true } : {}),
                  })),
                }
              : {}),
            ...(message.streaming
              ? { isError: true, error: 'Response was interrupted. Try again.' }
              : {}),
          }))
        }
      }
      const chat = document.chats.find((item) => item.id === document.active && !item.trashed)
      const version = chat?.versions.find((item) => item.id === chat.active)
      if (!chat || !version) throw new Error('Saved conversation is unavailable.')
      working.current = document
      boundKey.current = key
      setSession(document)
      replace(version.messages, version.draft, version.draftContext)
      setError('')
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : labels.failed)
      return true
    }
  }
  const restorePersistent = async () => {
    const key = latest.current.getKey()
    if (!key) return false
    try {
      const stored = await loadNative(key)
      const raw = localStorage.getItem(storageKey(key))
      const journal = raw ? (JSON.parse(raw) as Session<T>) : null
      const durable = stored?.state as Session<T> | undefined
      if (durable && (!journal || durable.revision > journal.revision))
        localStorage.setItem(storageKey(key), JSON.stringify(durable))
      const restored = restoreStored()
      if (restored && working.current) saveNative(working.current, key)
      return restored
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : labels.failed)
      return restoreStored()
    }
  }
  const ensure = (checkpoint = false): Session<T> => {
    if (latest.current.busy && !checkpoint)
      throw new Error('Stop the current response before changing conversation history.')
    const key = latest.current.getKey()
    if (boundKey.current !== key) {
      working.current = null
      restoreStored()
    }
    if (working.current) return capture(working.current)
    const id = newId(),
      version = newId()
    return {
      schema: 1,
      revision: 0,
      active: id,
      chats: [
        {
          id,
          title:
            latest.current.messages
              .find((message) => message.role === 'user')
              ?.text.trim()
              .slice(0, 100) || labels.newChat,
          active: version,
          versions: [
            {
              id: version,
              label: labels.original,
              messages: snapshot(latest.current.messages),
              draft: latest.current.draft,
              draftContext: snapshotEditorDraftContext(latest.current.getDraftContext?.()),
            },
          ],
        },
      ],
    }
  }
  const attempt = (work: () => void) => {
    try {
      work()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : labels.failed)
    }
  }
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (latest.current.busy && latest.current.getKey())
        attempt(() => {
          persist(ensure(true))
        })
    }, 750)
    const flush = () => {
      try {
        if (!working.current || latest.current.getKey() !== boundKey.current) return
        const document = capture(working.current),
          key = storageKey(boundKey.current!)
        const current = localStorage.getItem(key)
        if (current && JSON.parse(current).revision !== document.revision) return
        const json = JSON.stringify({ ...document, revision: document.revision + 1 })
        if (json.length <= 4 * 1024 * 1024) {
          localStorage.setItem(key, json)
          working.current = JSON.parse(json)
          saveNative(working.current!, boundKey.current!)
        }
      } catch {
        /* The live panel reports storage errors during checkpoints. */
      }
    }
    window.addEventListener('pagehide', flush)
    return () => {
      clearInterval(timer)
      window.removeEventListener('pagehide', flush)
      flush()
    }
    // Checkpoints read the current adapter through its ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (args.busy) return
    const timer = window.setTimeout(
      () =>
        attempt(() => {
          const key = latest.current.getKey()
          if (!key) return
          if (boundKey.current !== key && restoreStored()) return
          persist(ensure())
        }),
      500,
    )
    return () => clearTimeout(timer)
    // Context signals cover preferences held outside React state, such as the model ID.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [args.messages, args.draft, args.busy, args.getDraftContext, draftContextRevision])
  const revise = (
    index: number,
    kind: 'edit' | 'retry' | 'regenerate' | 'delete',
    text?: string,
  ) => {
    const document = ensure(),
      chat = document.chats.find((item) => item.id === document.active)!
    const start = questionIndex(latest.current.messages, index),
      user = latest.current.messages[start]
    if (!user) throw new Error('Question no longer exists.')
    if (chat.versions.length >= 100)
      throw new Error('Branch into a new chat before creating more versions.')
    const messages = snapshot(latest.current.messages.slice(0, start)),
      id = newId()
    const answer = latest.current.messages
      .slice(start + 1, turnEnd(latest.current.messages, start))
      .filter((message) => message.role === 'assistant')
      .map((message) => message.text)
      .join('\n\n')
    const hasChanges = latest.current.messages
      .slice(start + 1, turnEnd(latest.current.messages, start))
      .some((message) => (message.tools?.length ?? 0) > 0)
    const draft = kind === 'delete' ? latest.current.draft : (text ?? user.text)
    const currentContext = snapshotEditorDraftContext(latest.current.getDraftContext?.())
    const draftContext =
      kind === 'delete' ? currentContext : freshEditorDraftContext(currentContext)
    const next = {
      ...chat,
      active: id,
      versions: [
        ...chat.versions,
        {
          id,
          parent: chat.active,
          sourceMessageId: snapshot([user])[0]?.id,
          kind,
          explanationOnly: kind === 'regenerate' || (kind === 'retry' && hasChanges),
          label:
            kind === 'edit'
              ? labels.edit
              : kind === 'retry'
                ? labels.retry
                : kind === 'regenerate'
                  ? labels.regenerate
                  : labels.remove,
          messages,
          draft,
          draftContext,
        },
      ],
    }
    persist({
      ...document,
      chats: document.chats.map((item) => (item.id === chat.id ? next : item)),
    })
    replace(messages, draft, draftContext)
    if (kind !== 'delete') {
      if (kind === 'regenerate' || (kind === 'retry' && hasChanges))
        latest.current.loop()?.prepareAnswerRegeneration(answer)
      latest.current.send(user, text ?? user.instruction ?? user.text, text ?? user.text)
    }
  }
  const switchChat = (chatId: string, versionId?: string) => {
    const document = ensure(),
      chat = document.chats.find((item) => item.id === chatId && !item.trashed)
    const version = chat?.versions.find((item) => item.id === (versionId ?? chat.active))
    if (!chat || !version) throw new Error('Conversation no longer exists.')
    persist({
      ...document,
      active: chat.id,
      chats: document.chats.map((item) =>
        item.id === chat.id ? { ...item, active: version.id } : item,
      ),
    })
    replace(version.messages, version.draft, version.draftContext)
    setOpen(false)
  }
  const newChat = () => {
    const document = ensure(),
      id = newId(),
      version = newId()
    const draftContext = freshEditorDraftContext(
      snapshotEditorDraftContext(latest.current.getDraftContext?.()),
    )
    if (document.chats.length >= 100)
      throw new Error('Export and remove an older conversation before creating another.')
    persist({
      ...document,
      active: id,
      chats: [
        ...document.chats,
        {
          id,
          title: labels.newChat,
          active: version,
          versions: [
            { id: version, label: labels.original, messages: [], draft: '', draftContext },
          ],
        },
      ],
    })
    replace([], '', draftContext)
  }
  const actions = (index: number, renderMessage?: (editor: ReactNode) => ReactNode) => {
    const message = args.messages[index]
    if (!message) return null
    const hasReply = args.messages
      .slice(index + 1, turnEnd(args.messages, index))
      .some(
        (item) =>
          item.role === 'assistant' && !!(item.text.trim() || item.tools?.length || item.error),
      )
    const exchangeActions = message.role === 'assistant' || !hasReply
    const finalAnswer = isFinalAnswer(
      args.messages,
      index,
      (item) => !!(item.text.trim() || item.tools?.length || item.error),
    )
    if (
      message.role === 'assistant' &&
      (!finalAnswer || (args.busy && turnEnd(args.messages, index) === args.messages.length))
    )
      return null
    return (
      <ChatMessageActions
        key={index}
        renderMessage={renderMessage}
        text={message.text}
        skills={message.skills}
        lang={args.lang}
        disabled={args.busy}
        deleteCount={
          args.messages
            .slice(questionIndex(args.messages, index))
            .filter((item) => item.role === 'user').length
        }
        onEdit={message.role === 'user' ? (text) => revise(index, 'edit', text) : undefined}
        onRetry={
          message.role === 'user' &&
          (message.undelivered ||
            args.messages
              .slice(index + 1, turnEnd(args.messages, index))
              .some((item) => item.error || item.isError))
            ? () => revise(index, 'retry')
            : undefined
        }
        onRegenerate={
          message.role === 'assistant' &&
          !!message.text.trim() &&
          !message.isError &&
          !message.error &&
          finalAnswer
            ? () => revise(index, 'regenerate')
            : undefined
        }
        onDelete={
          exchangeActions && questionIndex(args.messages, index) >= 0
            ? () => revise(index, 'delete')
            : undefined
        }
        onBranch={
          !exchangeActions
            ? undefined
            : () => {
                const document = ensure(),
                  chat = document.chats.find((item) => item.id === document.active)!,
                  id = newId(),
                  version = newId()
                if (document.chats.length >= 100) throw new Error('Conversation storage is full.')
                const messages = snapshot(
                  args.messages.slice(
                    0,
                    turnEnd(args.messages, index) < 0 ? index + 1 : turnEnd(args.messages, index),
                  ),
                )
                persist({
                  ...document,
                  active: id,
                  chats: [
                    ...document.chats,
                    {
                      id,
                      title: `${chat.title} (branch)`,
                      source: chat.id,
                      actions: fileChanges(document),
                      active: version,
                      versions: [{ id: version, label: labels.original, messages, draft: '' }],
                    },
                  ],
                })
                replace(messages, '')
              }
        }
      />
    )
  }
  const updateChat = (id: string, change: (chat: Chat<T>) => Chat<T> | null) => {
    let document = ensure()
    document = {
      ...document,
      chats: document.chats.flatMap((chat) =>
        chat.id === id ? [change(chat)].filter((item): item is Chat<T> => !!item) : [chat],
      ),
    }
    if (!document.chats.some((chat) => chat.id === document.active && !chat.trashed)) {
      const next = document.chats.find((chat) => !chat.trashed && !chat.archived)
      if (next) document.active = next.id
      else {
        const cid = newId(),
          vid = newId()
        document.active = cid
        document.chats.push({
          id: cid,
          title: labels.newChat,
          active: vid,
          versions: [{ id: vid, label: labels.original, messages: [], draft: '' }],
        })
      }
    }
    persist(document)
    const active = document.chats.find((chat) => chat.id === document.active)!,
      version = active.versions.find((item) => item.id === active.active)!
    replace(version.messages, version.draft, version.draftContext)
  }
  const active = session?.chats.find((chat) => chat.id === session.active),
    version = active?.versions.find((item) => item.id === active.active)
  const conversationMenu = open ? (
    <AnchoredPopover
      className="chat-history-panel"
      anchor={historyMenuAnchor.current?.querySelector<HTMLButtonElement>('button') ?? null}
      label={labels.history}
      onClose={() => setOpen(false)}
      heightLimit={(height) => Math.min(height * 0.6, 480)}
    >
      <div className="chat-history-heading">
        <strong>{labels.history}</strong>
        <button
          type="button"
          className="chat-history-close"
          aria-label={labels.closeHistory}
          title={labels.closeHistory}
          onClick={() => setOpen(false)}
        >
          <HistoryIcon kind="close" />
        </button>
      </div>
      <input
        type="search"
        aria-label={labels.search}
        placeholder={labels.search}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <select
        aria-label={labels.history}
        value={view}
        onChange={(event) => setView(event.target.value as typeof view)}
      >
        <option value="active">{labels.active}</option>
        <option value="archived">{labels.archived}</option>
        <option value="trash">{labels.trash}</option>
      </select>
      {deleted && (
        <button
          type="button"
          disabled={args.busy}
          onClick={() =>
            attempt(() => {
              updateChat(deleted, (chat) => ({ ...chat, trashed: false }))
              setDeleted(null)
            })
          }
        >
          {labels.undo}
        </button>
      )}
      {session?.chats
        .filter(
          (chat) =>
            (view === 'trash'
              ? chat.trashed
              : !chat.trashed && (view === 'archived' ? chat.archived : !chat.archived)) &&
            `${chat.title}\n${chat.versions.map((item) => item.messages.map((message) => message.text).join('\n')).join('\n')}`
              .toLocaleLowerCase()
              .includes(query.toLocaleLowerCase()),
        )
        .map((chat) => (
          <div className="chat-history-row" key={chat.id}>
            <div className="chat-history-row-heading">
              <button
                type="button"
                className={`chat-history-select${chat.id === session.active ? ' is-active' : ''}`}
                disabled={args.busy || chat.trashed}
                aria-current={chat.id === session.active ? 'true' : undefined}
                onClick={() =>
                  attempt(() => {
                    switchChat(chat.id)
                    setOpen(false)
                  })
                }
                title={chat.title}
              >
                {chat.title}
              </button>
              <div className="chat-history-actions-anchor">
                <button
                  type="button"
                  className="chat-history-icon"
                  aria-label={labels.more}
                  title={labels.more}
                  aria-haspopup="menu"
                  aria-expanded={actionsOpenId === chat.id}
                  disabled={args.busy}
                  onClick={(event) => {
                    actionsTrigger.current = event.currentTarget
                    setActionsOpenId((id) => (id === chat.id ? null : chat.id))
                  }}
                >
                  <HistoryIcon kind="more" />
                </button>
                {actionsOpenId === chat.id && (
                  <AnchoredMenu
                    className="chat-history-actions-menu"
                    anchor={actionsTrigger.current}
                    label={labels.more}
                    onClose={() => setActionsOpenId(null)}
                  >
                    {chat.trashed ? (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setActionsOpenId(null)
                            attempt(() =>
                              updateChat(chat.id, (item) => ({ ...item, trashed: false })),
                            )
                          }}
                        >
                          <HistoryIcon kind="restore" />
                          {labels.restore}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="is-danger"
                          disabled={args.busy}
                          onClick={() => {
                            setActionsOpenId(null)
                            setPurge(chat.id)
                          }}
                        >
                          <HistoryIcon kind="trash" />
                          {labels.permanent}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={args.busy}
                          onClick={() => {
                            setRename(chat.id)
                            setName(chat.title)
                            setActionsOpenId(null)
                          }}
                        >
                          <HistoryIcon kind="rename" />
                          {labels.rename}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={args.busy}
                          onClick={() => {
                            setActionsOpenId(null)
                            attempt(() =>
                              updateChat(chat.id, (item) => ({
                                ...item,
                                archived: !item.archived,
                              })),
                            )
                          }}
                        >
                          <HistoryIcon kind={chat.archived ? 'restore' : 'archive'} />
                          {chat.archived ? labels.restore : labels.archive}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="is-danger"
                          disabled={args.busy}
                          onClick={() => {
                            setActionsOpenId(null)
                            attempt(() => {
                              updateChat(chat.id, (item) => ({ ...item, trashed: true }))
                              setDeleted(chat.id)
                            })
                          }}
                        >
                          <HistoryIcon kind="trash" />
                          {labels.trash}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setActionsOpenId(null)
                            exportConversation(
                              chat.title,
                              chat.versions.find((item) => item.id === chat.active)!.messages,
                              'md',
                              chat,
                            )
                          }}
                        >
                          <HistoryIcon kind="export" />
                          {labels.export}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setActionsOpenId(null)
                            exportConversation(
                              chat.title,
                              chat.versions.find((item) => item.id === chat.active)!.messages,
                              'json',
                              chat,
                            )
                          }}
                        >
                          <HistoryIcon kind="json" />
                          {labels.exportJson}
                        </button>
                      </>
                    )}
                  </AnchoredMenu>
                )}
              </div>
            </div>
            {rename === chat.id && (
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  attempt(() => {
                    updateChat(chat.id, (item) => ({ ...item, title: name.trim() }))
                    setRename(null)
                  })
                }}
              >
                <input
                  aria-label={labels.title}
                  value={name}
                  maxLength={200}
                  onChange={(event) => setName(event.target.value)}
                />
                <button type="submit" disabled={!name.trim() || args.busy}>
                  {labels.saveTitle}
                </button>
                <button type="button" onClick={() => setRename(null)}>
                  {labels.cancel}
                </button>
              </form>
            )}
            {purge === chat.id && (
              <div role="group" aria-label={labels.permanent}>
                <p>{labels.permanentHint}</p>
                <button type="button" onClick={() => setPurge(null)}>
                  {labels.cancel}
                </button>
                <button
                  type="button"
                  disabled={args.busy}
                  onClick={() =>
                    attempt(() => {
                      updateChat(chat.id, () => null)
                      setPurge(null)
                    })
                  }
                >
                  {labels.permanent}
                </button>
              </div>
            )}
          </div>
        ))}
    </AnchoredPopover>
  ) : null
  const saveStatus = error
    ? args.lang === 'ar'
      ? 'يتطلب الحفظ الانتباه'
      : args.lang === 'ja'
        ? '保存を確認してください'
        : 'Save needs attention'
    : saving
      ? args.lang === 'ar'
        ? 'جارٍ الحفظ…'
        : args.lang === 'ja'
          ? '保存中…'
          : 'Saving…'
      : args.lang === 'ar'
        ? 'محفوظ محلياً'
        : args.lang === 'ja'
          ? 'ローカルに保存済み'
          : 'Saved locally'
  const options = (
    <button
      type="button"
      role="menuitem"
      className="nawa-chat-export"
      aria-label={labels.export}
      title={labels.export}
      data-tip={labels.export}
      onClick={() => exportConversation(active?.title ?? labels.newChat, args.messages, 'md')}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M8 2.2v7.2M5.1 6.6 8 9.5l2.9-2.9M3 10.2v2.2c0 .9.7 1.6 1.6 1.6h6.8c.9 0 1.6-.7 1.6-1.6v-2.2"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {labels.export}
    </button>
  )
  const headerActions = (
    <div className="editor-chat-header-tools">
      <div className="editor-chat-history-menu-anchor" ref={historyMenuAnchor}>
        <button
          type="button"
          className="ai-header-btn editor-chat-header-action"
          disabled={args.busy}
          aria-label={labels.history}
          aria-expanded={open}
          title={labels.history}
          data-tip={labels.history}
          onClick={() =>
            attempt(() => {
              persist(ensure())
              setOpen(!open)
            })
          }
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M3 4.5H1.5v-2M1.7 4.5A6 6 0 1 1 1.5 8"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinecap="round"
            />
            <path
              d="M8 4.5v3.8l2.6 1.4"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        {conversationMenu}
      </div>
      <span role="status" className="editor-chat-visually-hidden">
        {saveStatus}
      </span>
    </div>
  )
  const changes = fileChanges(session)
  const sources = (
    <div className="chat-composer-sources">
      {changes.length > 0 && (
        <ChatComposerMenu
          lang={args.lang}
          label={labels.fileChanges}
          summary={`${labels.fileChanges} · ${changes.length}`}
          className="chat-composer-file-changes"
          panelClassName="chat-source-status-body chat-file-changes-menu"
          icon={
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9.5 1.5H3v13h10v-9Zm0 0v4H13M5 8h6M5 11h4" />
            </svg>
          }
        >
          <ul>
            {changes.map((action) => (
              <li key={action.id}>{action.summary}</li>
            ))}
          </ul>
        </ChatComposerMenu>
      )}
      {active && (
        <ChatBranchMenu
          lang={args.lang}
          versions={active.versions}
          activeId={active.active}
          disabled={args.busy}
          onSelect={(id) => attempt(() => switchChat(active.id, id))}
        />
      )}
      <SourceStatusMenu lang={args.lang} summary={SOURCE_LABELS[args.lang].sources}>
        <p role="status">{sourceNotice}</p>
      </SourceStatusMenu>
    </div>
  )
  const toolbar = (
    <>
      {(version?.parent || active?.source) && (
        <div className="chat-session-toolbar">
          {version?.parent && (
            <button
              type="button"
              disabled={args.busy}
              onClick={() => attempt(() => switchChat(active!.id, version.parent))}
            >
              {labels.undoChat}
            </button>
          )}
          {active?.source && (
            <button
              type="button"
              disabled={args.busy}
              onClick={() => attempt(() => switchChat(active.source!))}
            >
              {labels.original} · {labels.currentFiles}
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="chat-message-edit" role="alert">
          {error}{' '}
          <button
            type="button"
            onClick={() =>
              attempt(() => {
                const key = latest.current.getKey()
                if (key) nativeContent.current.delete(key)
                persist(ensure(true))
              })
            }
          >
            {labels.retry}
          </button>
        </p>
      )}
      {version?.explanationOnly && (
        <span className="chat-session-source">{labels.explanation}</span>
      )}
    </>
  )
  const rebind = () => {
    const key = latest.current.getKey()
    if (!key || key === boundKey.current || !working.current) return
    const document = capture(working.current),
      raw = localStorage.getItem(storageKey(key))
    const target = raw ? (JSON.parse(raw) as Session<T>) : null
    persist({
      ...document,
      revision: target?.revision ?? document.revision,
      chats: [
        ...(target?.chats.filter((chat) => !document.chats.some((item) => item.id === chat.id)) ??
          []),
        ...document.chats,
      ],
    })
  }
  return {
    bindSourceGuard,
    /** Stable across checkpoints; changes only with the stored conversation or version. */
    conversationKey:
      active && boundKey.current === latest.current.getKey()
        ? JSON.stringify([boundKey.current, active.id, active.active])
        : null,
    toolbar,
    headerActions,
    sources,
    options,
    actions,
    restoreStored,
    restorePersistent,
    rebind,
    /** Call after changing context that does not already update the editor's state. */
    draftContextChanged: () => setDraftContextRevision((revision) => revision + 1),
    newChat: () => {
      try {
        newChat()
        return true
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : labels.failed)
        return false
      }
    },
    retryAt: (index: number) => revise(index, 'retry'),
    retry: () => {
      const start = questionIndex(args.messages, args.messages.length - 1)
      if (start >= 0) revise(start, 'regenerate')
    },
  }
}
