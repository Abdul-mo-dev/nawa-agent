import { ChatFailureNotice, logChatFailure } from '@nawa/ui'
import { useConversationReasoning } from './chat/useConversationReasoning'
import { chatFailure, chatLabel, chatError, type ChatFailure } from '@nawa/ui/chat-feedback'
// Modified for Nawa: product branding and upgrade compatibility.
import { initializeHistory } from './history/initialize-history'
import { rememberTool, turnMemory } from '../../application/history/turn-memory'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AgentLoop, agentRunCompletion, type AgentRunOutcome } from '@nawa/agent-core'
import {
  applyChatModel,
  agentPolicyOf,
  modelSupportsVision,
  type AiSettings,
} from '@nawa/ai-provider/browser'
import {
  FluentIcon,
  AiComposer,
  AiPanelResizer,
  useConversationActions,
  ChatContextMenu,
  AiTypingIndicator,
  ChatModelPicker,
  Markdown,
  ChatPanelHeader,
  ChatNewButton,
  useAiPanelWidth,
  CHAT_LABELS,
} from '@nawa/ui'
import { HistoryPanel } from './history/HistoryPanel'
import { EmptySpacePattern, PatternBlankSpace } from './appearance/EmptySpacePattern'
import '@nawa/ui/markdown.css'
import '@nawa/ui/chat-model-picker.css'
import type { ConversationRecord, HistoryMessage } from '../../shared/conversation-api'
import type { FilePreview } from '../../shared/file-preview'
import { aiLangDirective, useI18n } from './locale'
import { previewText } from './file-preview-labels'
import { useSidebarText } from './explorer/sidebar-i18n'
import { createPreviewSkill } from './ai/preview-skill'
import { completedPreviewHistory, interruptPreviewHistory } from './ai/preview-history'
import { SourceStatusBar, AnswerSourceStatus } from './SourceStatus'
import { createShellTransport } from './ai/transport'
import {
  ConversationBuffer,
  flushDetachedBuffers,
  retainUntilSaved,
} from '../../application/history/conversation-buffer'
import './directory-chat.css'

export function PreviewAssistant({
  preview,
  open = true,
  onCollapse,
  onOpenModels,
}: {
  preview: FilePreview
  open?: boolean
  onOpenModels?: (() => void) | undefined
  onCollapse?: (() => void) | undefined
}) {
  const { lang } = useI18n(),
    t = previewText(lang)
  const [record, setRecord] = useState<ConversationRecord | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setRecord(null)
    setError('')
    void (async () => {
      await flushDetachedBuffers()
      await initializeHistory()
      // A file path is an isolated history key; no folder scanning or access is granted.
      const list = await window.nawaHistory.list({ folder: preview.path })
      let remembered: ConversationRecord | null = null
      try {
        const id = localStorage.getItem(`nawa.history-active:${preview.path}`)
        if (id) {
          const saved = await window.nawaHistory.get(id)
          if (saved.folder === preview.path && !saved.archivedAt && !saved.trashedAt)
            remembered = saved
        }
      } catch {
        /* Fall back to the latest available conversation. */
      }
      const next =
        remembered ??
        (list.conversations[0]
          ? await window.nawaHistory.get(list.conversations[0].id)
          : await window.nawaHistory.create({ folder: preview.path, folderName: preview.name }))
      if (live) setRecord(next)
    })().catch((cause) => {
      if (live) setError(chatError(lang, cause))
    })
    return () => {
      live = false
    }
  }, [preview.path, preview.name, attempt])
  return record ? (
    <PreviewConversation
      key={record.id}
      open={open}
      preview={preview}
      record={record}
      onCollapse={onCollapse}
      onOpenModels={onOpenModels}
      onOpen={async (id) => {
        await flushDetachedBuffers()
        setRecord(await window.nawaHistory.get(id))
        localStorage.setItem(`nawa.history-active:${preview.path}`, id)
      }}
      onNew={async () => {
        const next = await window.nawaHistory.create({
          folder: preview.path,
          folderName: preview.name,
        })
        setRecord(next)
        localStorage.setItem(`nawa.history-active:${preview.path}`, next.id)
      }}
    />
  ) : (
    <aside className="preview-assistant" aria-label={t.assistant}>
      <p role={error ? 'alert' : 'status'}>{error || t.loading}</p>
      {error && (
        <button type="button" onClick={() => setAttempt((value) => value + 1)}>
          {t.retry}
        </button>
      )}
    </aside>
  )
}

function PreviewConversation({
  preview,
  open,
  record,
  onNew,
  onOpen,
  onCollapse,
  onOpenModels,
}: {
  preview: FilePreview
  open: boolean
  record: ConversationRecord
  onNew(): Promise<void>
  onOpen(id: string): Promise<void>
  onOpenModels?: (() => void) | undefined
  onCollapse?: (() => void) | undefined
}) {
  const { lang } = useI18n(),
    t = previewText(lang)
  const { s } = useSidebarText()
  const langRef = useRef(lang)
  const panelWidth = useAiPanelWidth('preview-ai-panel-width', open)
  const { asideRef, resizing } = panelWidth
  langRef.current = lang
  const previewRef = useRef(preview)
  previewRef.current = preview
  const buffer = useMemo(() => new ConversationBuffer(record, window.nawaHistory), [record])
  const data = useSyncExternalStore(buffer.subscribe, buffer.getSnapshot, buffer.getSnapshot)
  const [reasoning, setReasoning] = useConversationReasoning(data.id, data.modelId)
  const archived = !!record.archivedAt
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const historyAnchor = useRef<HTMLDivElement>(null)
  const loopRef = useRef<AgentLoop | null>(null)
  const toolResults = useRef<Parameters<typeof rememberTool>[0]>([])
  const settingsRef = useRef<AiSettings | null>(null)
  const visionRef = useRef(false)
  const modelRef = useRef('')
  const alive = useRef(true),
    generation = useRef(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const follow = useRef(true)

  useEffect(() => {
    if (!historyOpen) return
    const dismiss = (event: PointerEvent) => {
      const target = event.target
      if (
        !historyAnchor.current?.contains(target as Node) &&
        !(target instanceof Element && target.closest('.nawa-history-panel'))
      )
        setHistoryOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setHistoryOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [historyOpen])
  const patchReply = (
    text: string,
    done = false,
    error = false,
    outcome: AgentRunOutcome = 'completed',
    failure?: ChatFailure,
  ) => {
    buffer.edit((current) => {
      const requestId = current.messages.at(-1)?.request?.id
      return {
        ...current,
        messages: current.messages.map((message, i) =>
          i === current.messages.length - 1 && message.role === 'assistant'
            ? {
                ...message,
                text: failure ? message.text : text,
                streaming: !done,
                error,
                ...(done && message.request
                  ? {
                      request: {
                        ...message.request,
                        outcome,
                        ...(failure ? { failure } : {}),
                        ...(outcome === 'completed' && toolResults.current.length
                          ? { results: toolResults.current }
                          : {}),
                      },
                    }
                  : {}),
              }
            : done && requestId && message.request?.id === requestId
              ? { ...message, request: { ...message.request, outcome } }
              : message,
        ),
      }
    })
  }
  const save = () => {
    void buffer.flush().catch(() => {
      if (alive.current) setHistoryError(chatLabel(lang, 'save'))
    })
  }
  const deleteChat = async (id: string) => {
    await buffer.flush()
    await window.nawaHistory.delete(id)
    if (id === record.id) {
      const list = await window.nawaHistory.list({ folder: preview.path })
      if (list.conversations[0]) await onOpen(list.conversations[0].id)
      else await onNew()
    }
  }
  const archiveChat = async (id: string, archive: boolean) => {
    await buffer.flush()
    await window.nawaHistory.archive(id, archive)
    if (id === record.id) await onOpen(id)
  }
  useEffect(() => {
    alive.current = true
    if (archived) return
    if (
      buffer
        .getSnapshot()
        .messages.some((message) => message.streaming || message.request?.outcome === 'running')
    )
      buffer.edit((current) => ({
        ...current,
        messages: interruptPreviewHistory(current.messages),
      }))
    const timer = setInterval(() => {
      void buffer.saveOnce().catch(() => {
        if (alive.current) setHistoryError(chatLabel(lang, 'save'))
      })
    }, 1500)
    return () => {
      // This ref is a request counter, not a captured DOM node.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      generation.current++
      const loop = loopRef.current
      loopRef.current = null
      alive.current = false
      loop?.cancel()
      clearInterval(timer)
      if (
        buffer
          .getSnapshot()
          .messages.some((message) => message.streaming || message.request?.outcome === 'running')
      )
        buffer.edit((current) => ({
          ...current,
          messages: interruptPreviewHistory(current.messages),
        }))
      retainUntilSaved(buffer)
    }
  }, [archived, buffer])
  useEffect(() => {
    if (follow.current) scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [data.messages, notice])
  const send = async () => {
    const question = buffer.getSnapshot().draft.trim()
    if (!question || busy || archived) return
    const sequence = ++generation.current
    setBusy(true)
    setNotice('')
    follow.current = true
    try {
      if (!preview.sourceHash)
        throw new Error('The source snapshot is unavailable. Refresh the preview.')
      await window.nawaFilePreview.verify(preview.path, preview.sourceHash)
      const settings = applyChatModel(
        await window.aiOffice.getAiSettings(),
        buffer.getSnapshot().modelId,
      )
      if (!alive.current || sequence !== generation.current) return
      settingsRef.current = { ...settings, selectedReasoning: reasoning }
      visionRef.current = modelSupportsVision(settings)
      const modelKey = `${buffer.getSnapshot().modelId}:${visionRef.current}:${preview.sourceHash ?? ''}`
      if (modelRef.current !== modelKey) {
        loopRef.current = null
        modelRef.current = modelKey
      }
      if (!loopRef.current) {
        const loop: AgentLoop = new AgentLoop({
          transport: createShellTransport(
            () => settingsRef.current!,
            () => langRef.current,
          ),
          skill: createPreviewSkill(
            () => previewRef.current,
            (path, hash) => window.nawaFilePreview.recognizeText(path, hash),
            () => visionRef.current,
          ),
          validateResponse: async () => {
            await window.nawaFilePreview.verify(preview.path, preview.sourceHash!)
          },
          ...agentPolicyOf(settings),
          maxTurns: Math.min(12, agentPolicyOf(settings).maxTurns),
          systemSuffix: () => aiLangDirective(langRef.current),
          events: {
            onText: (text) => {
              if (alive.current && loopRef.current === loop) patchReply(text)
            },
            onToolStart: () => {
              if (alive.current && loopRef.current === loop)
                setNotice(previewText(langRef.current).working)
            },
            onToolExecuted: ({ call, execution }) => {
              if (alive.current && loopRef.current === loop)
                rememberTool(toolResults.current, call.name, execution)
              if (alive.current && loopRef.current === loop)
                setNotice(execution.isError ? chatError(langRef.current, execution.output) : '')
            },
            onDone: (result) => {
              if (!alive.current || loopRef.current !== loop) return
              const completion = agentRunCompletion(result)
              patchReply(
                result.text || (result.cancelled ? '' : previewText(langRef.current).noReply),
                true,
                completion.outcome !== 'completed',
                completion.outcome,
              )
              setBusy(false)
              setNotice(completion.notice ? previewText(langRef.current)[completion.notice] : '')
              if (completion.outcome !== 'completed') loopRef.current = null
              save()
            },
            onError: (error) => {
              if (alive.current && loopRef.current === loop) {
                logChatFailure('preview', error)
                patchReply('', true, true, 'failed', chatFailure(error))
                loopRef.current = null
                setBusy(false)
                setNotice('')
                save()
              }
            },
          },
        })
        loop.restore(completedPreviewHistory(buffer.getSnapshot().messages, preview.sourceHash))
        loopRef.current = loop
      }
      const now = Date.now()
      toolResults.current = []
      const previous = buffer.getSnapshot()
      const snapshotHash = preview.sourceHash
      loopRef.current.setConversationMemory(() =>
        turnMemory(previous.messages, { snapshotHash }, previous),
      )
      const requestId = crypto.randomUUID()
      buffer.edit((current) => ({
        ...current,
        draft: '',
        lastChatAt: now,
        messages: [
          ...current.messages,
          {
            id: crypto.randomUUID(),
            role: 'user',
            text: question,
            createdAt: now,
            snapshotHash: preview.sourceHash,
            request: { id: requestId, phase: 'user', outcome: 'running' },
          },
          {
            id: crypto.randomUUID(),
            role: 'assistant',
            text: '',
            createdAt: now,
            streaming: true,
            snapshotHash: preview.sourceHash,
            request: { id: requestId, phase: 'final', outcome: 'running' },
          },
        ],
      }))
      const image = visionRef.current ? preview.visionImage : undefined
      loopRef.current.run(
        question,
        image
          ? [
              {
                mime: image.slice(5, image.indexOf(';')),
                base64: image.slice(image.indexOf(',') + 1),
              },
            ]
          : undefined,
      )
    } catch (cause) {
      if (!alive.current || sequence !== generation.current) return
      setNotice(chatError(lang, cause))
      setBusy(false)
    }
  }
  const stop = () => {
    generation.current++
    const loop = loopRef.current
    loopRef.current = null
    buffer.edit((current) => ({ ...current, messages: interruptPreviewHistory(current.messages) }))
    loop?.cancel()
    setBusy(false)
    setNotice(previewText(langRef.current).stopped)
    save()
  }
  const manage = (action: Promise<void>) =>
    void action.catch((cause) => setNotice(chatError(lang, cause)))
  const actions = useConversationActions({
    lang,
    pinKey: 'workspace:' + record.id,
    title: data.title,
    disabled: busy,
    archived,
    rename: (title) =>
      manage(
        buffer
          .flush()
          .then(() => window.nawaHistory.rename(record.id, title))
          .then(() => onOpen(record.id)),
      ),
    archive: () => manage(archiveChat(record.id, !archived)),
    trash: () => manage(deleteChat(record.id)),
  })
  return (
    <aside
      id={panelWidth.panelId}
      ref={asideRef}
      className={`preview-assistant ws-chat workspace-chat-main nawa-chat-panel${resizing ? ' ai-panel-resizing' : ''}`}
      aria-label={t.assistant}
      aria-description={t.connected + ': ' + preview.path}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
    >
      <AiPanelResizer panel={panelWidth} lang={lang} />
      {actions.prompt}
      <ChatPanelHeader
        options={data.messages.length ? actions.menuItems : undefined}
        lang={lang}
        leadingControl={<span className="nawa-chat-title">{CHAT_LABELS[lang].fileChat}</span>}
        controls={
          <>
            <SourceStatusBar
              paths={[preview.path]}
              disabled={busy || archived}
              renderMenu={({ content }) => (
                <ChatContextMenu lang={lang} placement="below" sources={content} />
              )}
            />
            <ChatModelPicker
              panel="preview"
              lang={lang}
              onOpenSettings={onOpenModels}
              loadSettings={() => window.aiOffice.getAiSettings()}
              initialId={data.modelId}
              storageKey={`nawa.preview-model:${preview.path}`}
              reasoning={reasoning}
              onChange={(modelId, effort) => {
                if (effort !== undefined) setReasoning(modelId, effort)
                buffer.edit((current) =>
                  current.modelId === modelId ? current : { ...current, modelId },
                )
              }}
              disabled={busy || archived}
              compact
              placement="below"
            />
          </>
        }
        newChatControl={
          <ChatNewButton
            lang={lang}
            disabled={busy}
            onClick={() => {
              void buffer
                .flush()
                .then(onNew)
                .catch((cause) => setNotice(chatError(lang, cause)))
            }}
          />
        }
        onCollapse={onCollapse}
        collapseLabel={t.hide}
      >
        <div className="nawa-chat-conversation-row" style={{ flex: 'none', minWidth: 0 }}>
          <div className="nawa-directory-history-anchor" ref={historyAnchor}>
            <button
              type="button"
              className="nawa-chat-history ex-tool"
              aria-label={CHAT_LABELS[lang].history}
              title={CHAT_LABELS[lang].history}
              aria-haspopup="dialog"
              aria-expanded={historyOpen}
              disabled={busy}
              onClick={() => setHistoryOpen((open) => !open)}
            >
              <FluentIcon name="History" size={16} />
            </button>
            {historyOpen && (
              <HistoryPanel
                folder={preview.path}
                anchorRef={historyAnchor}
                currentId={record.id}
                version={data.revision}
                folderFilterEnabled={false}
                onOpen={async (id) => {
                  await buffer.flush()
                  await onOpen(id)
                  setHistoryOpen(false)
                }}
                onRename={async (id, title) => {
                  await buffer.flush()
                  await window.nawaHistory.rename(id, title)
                  if (id === record.id) await onOpen(id)
                }}
                onDelete={deleteChat}
                onArchive={archiveChat}
                onRestore={(id) => window.nawaHistory.restore(id)}
                onPurge={(id) => window.nawaHistory.purge(id)}
                onClose={() => setHistoryOpen(false)}
              />
            )}
          </div>
        </div>
      </ChatPanelHeader>
      <div
        className="ws-chat-scroll nawa-pattern-surface nawa-chat-pattern-scroll"
        ref={scrollRef}
        onScroll={(event) => {
          const element = event.currentTarget
          follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
        }}
      >
        <EmptySpacePattern placement="chat" active={!data.messages.length} />
        <div className="ws-chat-log nawa-chat-pattern-log" role="log" aria-live="polite">
          {!data.messages.length && (
            <div className="ws-chat-empty">
              <h2>{t.empty}</h2>
              <p>{preview.image ? t.imageHelp : t.messageHelp}</p>
            </div>
          )}
          {data.messages.map((message: HistoryMessage) => (
            <div
              key={message.id}
              className={`ws-chat-msg ws-chat-${message.role}${message.error ? ' ws-chat-error' : ''}`}
              dir="auto"
            >
              {message.role === 'assistant' ? (
                message.request?.outcome === 'failed' || (message.error && !message.request) ? (
                  <ChatFailureNotice
                    lang={lang}
                    partial={message.request?.failure ? message.text : undefined}
                    reason={message.request?.failure ?? message.text}
                  />
                ) : message.text ? (
                  <Markdown text={message.text} />
                ) : message.streaming ? (
                  <AiTypingIndicator label={t.working} />
                ) : null
              ) : (
                message.text
              )}
              {message.role === 'assistant' &&
                !message.streaming &&
                message.request &&
                message.request.outcome !== 'completed' && (
                  <div className="preview-assistant-notice" role="status">
                    {message.request.outcome === 'cancelled'
                      ? t.stopped
                      : message.request.outcome === 'failed'
                        ? null
                        : t.incomplete}
                    <button
                      type="button"
                      disabled={busy || archived || !!data.draft.trim()}
                      onClick={() => {
                        const question = data.messages.find(
                          (item) =>
                            item.role === 'user' && item.request?.id === message.request?.id,
                        )
                        if (!question) return
                        buffer.edit((current) => ({ ...current, draft: question.text }))
                        loopRef.current = null
                        void send()
                      }}
                    >
                      {t.retry}
                    </button>
                  </div>
                )}
              {message.snapshotHash && message.snapshotHash !== preview.sourceHash && (
                <small>{t.previousSnapshot}</small>
              )}
              {message.role === 'assistant' &&
                message.snapshotHash &&
                message.request?.outcome === 'completed' && (
                  <AnswerSourceStatus
                    evidence={[{ path: preview.path, hash: message.snapshotHash }]}
                    at={message.createdAt}
                  />
                )}
            </div>
          ))}
          {!!data.messages.length && <PatternBlankSpace placement="chat" />}
        </div>
      </div>
      {notice && (
        <p className="preview-assistant-notice" role="status">
          {notice}
        </p>
      )}
      {historyError && (
        <p role="alert">
          {historyError}
          <button
            type="button"
            onClick={() => {
              setHistoryError('')
              save()
            }}
          >
            {t.retry}
          </button>
        </p>
      )}
      {archived && (
        <div className="ws-chat-notice" role="status">
          {s('Restore this conversation before sending.')}{' '}
          <button
            type="button"
            className="ws-chat-close"
            onClick={() =>
              void archiveChat(record.id, false).catch((cause) => setNotice(chatError(lang, cause)))
            }
          >
            {CHAT_LABELS[lang].restore}
          </button>
        </div>
      )}
      <fieldset className="ws-chat-composer" disabled={archived}>
        <AiComposer
          layout="inline"
          value={data.draft}
          busy={busy}
          readOnly={archived}
          placeholder={t.ask}
          hintIdle=""
          hintBusy={t.working}
          sendLabel={t.send}
          stopLabel={t.stop}
          iconOnly
          onChange={(draft) => buffer.edit((current) => ({ ...current, draft }))}
          onSend={() => {
            void send()
          }}
          onStop={stop}
        />
      </fieldset>
    </aside>
  )
}
