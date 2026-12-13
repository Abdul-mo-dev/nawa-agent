// Modified for Nawa: product branding and upgrade compatibility.
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import type { AiSettings } from '@nawa/ai-provider/browser'
import type {
  LocalModelProfile,
  LocalModelsConfig,
  LocalModelsSnapshot,
} from '../../../shared/local-models-api'
import type { RagSettings as RagConfiguration } from '../../../shared/rag-api'
import { localModelAlias, newLocalProfile } from '../../../shared/local-model-command'
import { localModelStrings } from '../i18n/strings-local-models'
import { useI18n } from '../locale'
import { usePanelActivity } from '../explorer/panel-state'
import { RagSettings } from '../rag/RagSettings'
import { chatConnection, embeddingConnection } from './connections'
import { LocalProfileEditor } from './LocalProfileEditor'
import { ModelDownloads } from './ModelDownloads'
import './local-models.css'
import { RuntimeSetupPanel } from './RuntimeSetupPanel'
import { runtimeSetupStrings } from '../i18n/strings-runtime-setup'
import { RemoteModelsSettings } from '../remote-models/RemoteModelsSettings'

interface ChatSummary {
  name: string
  model: string
  baseUrl: string
}
function chatSummary(settings: AiSettings): ChatSummary {
  const chosen = settings.chatModels?.find((model) => model.id === settings.defaultChatModelId)
  const config = chosen?.config ?? settings.providers[settings.provider]
  return {
    name: chosen?.name ?? config?.model ?? '',
    model: config?.model ?? '',
    baseUrl: config?.baseUrl ?? '',
  }
}
const shortPath = (value: string) => value.split(/[\\/]/).pop() ?? value
const sameEndpoint = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '')
export function LocalModelsSettings({
  chat,
  applyBlocked = false,
  embeddingSuspended = false,
  openEmbeddingRequest = 0,
}: {
  chat: ReactNode
  applyBlocked?: boolean
  embeddingSuspended?: boolean
  openEmbeddingRequest?: number
}) {
  const { lang } = useI18n(),
    copy = localModelStrings[lang],
    id = useId()
  const [snapshot, setSnapshot] = useState<LocalModelsSnapshot | null>(null),
    [draft, setDraft] = useState<LocalModelsConfig | null>(null)
  const [selected, setSelected] = useState(''),
    [editorOpen, setEditorOpen] = useState(false),
    [sectionTab, setSectionTab] = useState<'local' | 'cloud' | 'setup'>('local'),
    [setupVisited, setSetupVisited] = useState(false)
  const [connectionEditor, setConnectionEditor] = useState<'chat' | 'embedding' | null>(null)
  const [visited, setVisited] = useState(new Set<'chat' | 'embedding'>())
  const [currentChat, setCurrentChat] = useState<ChatSummary | null>(null),
    [currentEmbedding, setCurrentEmbedding] = useState<RagConfiguration | null>(null)
  const [embeddingVersion, setEmbeddingVersion] = useState(0)
  const [localBusy, setBusy] = useState(false),
    [downloadPending, setDownloadPending] = useState(false)
  const [setupRunning, setSetupRunning] = useState(false)
  const [remoteEditing, setRemoteEditing] = useState(false),
    [remoteWorking, setRemoteWorking] = useState(false)
  const busy = localBusy || setupRunning || remoteWorking
  const [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const [confirm, setConfirm] = useState<'profile' | 'refresh' | { model: string } | null>(null)
  const alive = useRef(true),
    polling = useRef(false),
    editorHeading = useRef<HTMLDivElement>(null),
    confirmation = useRef<HTMLDivElement>(null)
  const dirty = !!draft && !!snapshot && JSON.stringify(draft) !== JSON.stringify(snapshot.config)
  const runtime = snapshot?.runtimes.find((r) => r.id === selected)
  const active = !!runtime && ['starting', 'running', 'stopping'].includes(runtime.state)
  const anyActive = !!snapshot?.runtimes.some((r) =>
    ['starting', 'running', 'stopping'].includes(r.state),
  )
  const downloading = downloadPending || snapshot?.download.state === 'downloading'
  usePanelActivity(
    'provider',
    'local-models',
    busy
      ? { kind: 'busy', text: copy.working, dirty }
      : dirty
        ? { kind: 'unsaved', text: copy.unsaved }
        : null,
  )
  const accept = (next: LocalModelsSnapshot, replace = false) => {
    if (!alive.current) return
    setSnapshot((previous) =>
      replace || !previous
        ? next
        : { ...next, config: previous.config, revision: previous.revision },
    )
    if (replace) {
      setDraft(next.config)
      setSelected((value) =>
        next.config.profiles.some((p) => p.id === value)
          ? value
          : (next.config.profiles[0]?.id ?? ''),
      )
    }
  }
  const selectTab = (tab: 'local' | 'cloud' | 'setup') => {
    setSectionTab(tab)
    if (tab === 'setup') setSetupVisited(true)
  }
  const onTabKeyDown = (event: ReactKeyboardEvent) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const tabs = ['local', 'cloud', 'setup'] as const,
      current = tabs.indexOf(sectionTab),
      next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? tabs.length - 1
            : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
    selectTab(tabs[next])
    document.getElementById(`${id}-tab-${tabs[next]}`)?.focus()
  }
  const openDownloads = () => {
    selectTab('setup')
    requestAnimationFrame(() =>
      document.getElementById(`${id}-downloads`)?.scrollIntoView({ block: 'start' }),
    )
  }
  const openConnection = (kind: 'chat' | 'embedding') => {
    selectTab('cloud')
    setVisited((values) => new Set([...values, kind]))
    setConnectionEditor((value) => (value === kind ? null : kind))
  }
  const discardDraft = () => {
    if (snapshot) setDraft(snapshot.config)
    setNotice('')
    setError('')
  }
  useEffect(() => {
    if (!openEmbeddingRequest) return
    selectTab('cloud')
    setVisited((values) => new Set([...values, 'embedding']))
    setConnectionEditor('embedding')
  }, [openEmbeddingRequest])
  useEffect(() => {
    if (!confirm) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const frame = requestAnimationFrame(() => {
      confirmation.current?.scrollIntoView({ block: 'nearest' })
      confirmation.current
        ?.querySelector<HTMLButtonElement>('button')
        ?.focus({ preventScroll: true })
    })
    return () => {
      cancelAnimationFrame(frame)
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [confirm])
  useEffect(() => {
    alive.current = true
    const readChat = () =>
      void window.aiOffice
        .getAiSettings?.()
        .then((settings) => {
          if (alive.current) setCurrentChat(chatSummary(settings))
        })
        .catch((e) => {
          if (alive.current) setError(String(e))
        })
    const readEmbedding = () =>
      void window.nawaRag
        ?.settings()
        .then((view) => {
          if (alive.current) setCurrentEmbedding(view.settings)
        })
        .catch((e) => {
          if (alive.current) setError(String(e))
        })
    readChat()
    readEmbedding()
    const offChat = window.aiOffice.onAiSettingsChanged?.(readChat),
      offEmbedding = window.nawaRag?.onChanged?.(readEmbedding)
    if (window.nawaLocalModels)
      void window.nawaLocalModels
        .inspect()
        .then((next) => accept(next, true))
        .catch((e) => {
          if (alive.current) setError(String(e))
        })
    const timer = setInterval(() => {
      if (!window.nawaLocalModels || polling.current) return
      polling.current = true
      void window.nawaLocalModels
        .inspect()
        .then((next) => accept(next))
        .catch((e) => {
          if (alive.current) setError(String(e))
        })
        .finally(() => {
          polling.current = false
        })
    }, 1000)
    return () => {
      alive.current = false
      clearInterval(timer)
      offChat?.()
      offEmbedding?.()
    }
  }, [])
  const perform = async (work: () => Promise<void>) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await work()
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  const modelName = (path: string) => shortPath(path).replace(/\.gguf$/i, '')
  const update = (patch: Partial<LocalModelProfile>) =>
    setDraft(
      (value) =>
        value && {
          ...value,
          profiles: value.profiles.map((p) => {
            if (p.id !== selected) return p
            const next = { ...p, ...patch }
            // A new (or still generically named) profile takes its name from
            // the model file it points at, so saving stores it under that name.
            if (patch.modelPath && patch.name === undefined) {
              const autoNamed =
                p.name === copy.chatModel ||
                p.name === copy.embeddingModel ||
                p.name === modelName(p.modelPath)
              if (autoNamed) next.name = modelName(patch.modelPath) || next.name
            }
            return next
          }),
        },
    )
  const save = async (value = draft) => {
    if (!value || !snapshot) return
    accept(await window.nawaLocalModels.save(value, snapshot.revision), true)
    setNotice(copy.saved)
  }
  const showEditor = (profileId: string) => {
    setSelected(profileId)
    setEditorOpen(true)
    setConfirm(null)
    requestAnimationFrame(() => editorHeading.current?.scrollIntoView({ block: 'nearest' }))
  }
  const add = (kind: LocalModelProfile['kind'] = 'chat', modelPath = '') => {
    if (!draft) return
    const next = newLocalProfile(kind, draft.profiles)
    next.name = modelPath
      ? shortPath(modelPath).replace(/\.gguf$/i, '')
      : kind === 'chat'
        ? copy.chatModel
        : copy.embeddingModel
    next.modelPath = modelPath
    setDraft({ ...draft, profiles: [...draft.profiles, next] })
    showEditor(next.id)
  }
  const choose = (kind: 'model' | 'engine') =>
    perform(async () => {
      const path = await window.nawaLocalModels.choosePath(kind)
      if (path && alive.current) {
        if (kind === 'model') update({ modelPath: path })
        else setDraft((value) => value && { ...value, executablePath: path })
      }
    })
  const isDefault = (p: LocalModelProfile) =>
    p.kind === 'chat'
      ? !!currentChat &&
        currentChat.model === localModelAlias(p) &&
        sameEndpoint(currentChat.baseUrl, `http://127.0.0.1:${p.port}/v1`)
      : currentEmbedding?.backend === 'local' &&
        currentEmbedding.model === localModelAlias(p) &&
        sameEndpoint(currentEmbedding.baseUrl, `http://127.0.0.1:${p.port}/v1`)
  const apply = (p: LocalModelProfile) =>
    perform(async () => {
      if (p.kind === 'chat') {
        const current = await window.aiOffice.getAiSettings()
        await window.aiOffice.setAiSettings(chatConnection(current, p))
        setCurrentChat(chatSummary(await window.aiOffice.getAiSettings()))
        window.dispatchEvent(new Event('nawa:models-changed'))
        setNotice(copy.chatApplied)
      } else {
        const current = await window.nawaRag.settings()
        const next = await window.nawaRag.save(
          embeddingConnection(current.settings, p, `${p.id}:${Date.now()}`),
          '',
        )
        setCurrentEmbedding(next.settings)
        setEmbeddingVersion((value) => value + 1)
        setNotice(copy.embeddingApplied)
      }
    })
  const download = (work: () => Promise<void>) => {
    setError('')
    setNotice('')
    setDownloadPending(true)
    void work()
      .catch((e) => {
        if (alive.current) setError(String(e))
      })
      .finally(() => {
        if (alive.current) setDownloadPending(false)
        void window.nawaLocalModels
          .inspect()
          .then((next) => accept(next))
          .catch(() => {})
      })
  }
  const embeddingName =
    currentEmbedding?.backend === 'native'
      ? copy.builtInModel
      : currentEmbedding?.backend === 'myagent'
        ? 'MyAgent'
        : currentEmbedding?.model
  const configuredChat = !!currentChat?.model
  const configuredEmbedding =
    !!currentEmbedding &&
    (currentEmbedding.backend === 'native' ||
      !!currentEmbedding.model ||
      !!currentEmbedding.serverUrl)
  const renderConfirm = () => {
    if (!confirm) return null
    const text =
      confirm === 'profile'
        ? copy.removeConfirm
        : confirm === 'refresh'
          ? copy.refreshDraft
          : copy.deleteModelConfirm
    return (
      <div className="lm-confirm" ref={confirmation} role="group" aria-label={text}>
        <p>{text}</p>
        <button
          type="button"
          className="set-btn danger"
          disabled={busy}
          onClick={() =>
            void perform(async () => {
              if (confirm === 'refresh') accept(await window.nawaLocalModels.inspect(), true)
              else if (confirm === 'profile' && draft)
                await save({
                  ...draft,
                  profiles: draft.profiles.filter((p) => p.id !== selected),
                })
              else if (typeof confirm === 'object')
                accept(await window.nawaLocalModels.removeModel(confirm.model))
              setConfirm(null)
            })
          }
        >
          {confirm === 'refresh' ? copy.refresh : copy.confirm}
        </button>
        <button type="button" className="set-btn" onClick={() => setConfirm(null)}>
          {copy.cancel}
        </button>
      </div>
    )
  }
  const renderEditor = (p: LocalModelProfile) => (
    <div ref={editorHeading} className="lm-inline-editor">
      <LocalProfileEditor
        profile={p}
        executable={draft?.executablePath ?? ''}
        engines={snapshot?.engines ?? []}
        executableDisabled={busy || anyActive}
        modelPaths={snapshot?.models ?? []}
        isNew={!snapshot?.config.profiles.some((item) => item.id === p.id)}
        disabled={active}
        busy={busy}
        dirty={dirty}
        logs={snapshot?.runtimes.find((r) => r.id === p.id)?.logs ?? ''}
        copy={copy}
        update={update}
        changeKind={(kind) => {
          if (!draft) return
          const defaults = newLocalProfile(
            kind,
            draft.profiles.filter((item) => item.id !== p.id),
          )
          update({
            kind,
            port: defaults.port,
            contextSize: defaults.contextSize,
            pooling: defaults.pooling,
            arguments: defaults.arguments,
            name:
              p.name === copy.chatModel || p.name === copy.embeddingModel
                ? kind === 'chat'
                  ? copy.chatModel
                  : copy.embeddingModel
                : p.name,
          })
        }}
        chooseModel={() => void choose('model')}
        chooseEngine={() => void choose('engine')}
        onExecutable={(path) => setDraft((value) => value && { ...value, executablePath: path })}
        save={() => void perform(() => save())}
        close={() => setEditorOpen(false)}
        remove={() => setConfirm('profile')}
      />
      <div className="lm-editor-runtime">
        <span>
          {copy.endpoint}: <code dir="ltr">http://127.0.0.1:{p.port}/v1</code>
        </span>
        <button
          type="button"
          className="set-btn"
          disabled={
            busy || dirty || snapshot?.runtimes.find((r) => r.id === p.id)?.state !== 'running'
          }
          title={
            snapshot?.runtimes.find((r) => r.id === p.id)?.state !== 'running'
              ? copy.useNeedsRunning
              : dirty
                ? copy.useNeedsSave
                : undefined
          }
          onClick={() =>
            void perform(async () => accept(await window.nawaLocalModels.control('restart', p.id)))
          }
        >
          {copy.restart}
        </button>
        {!isDefault(p) && (
          <button
            type="button"
            className="set-btn"
            disabled={
              busy ||
              dirty ||
              applyBlocked ||
              snapshot?.runtimes.find((r) => r.id === p.id)?.state !== 'running'
            }
            title={
              snapshot?.runtimes.find((r) => r.id === p.id)?.state !== 'running'
                ? copy.useNeedsRunning
                : dirty
                  ? copy.useNeedsSave
                  : undefined
            }
            onClick={() => void apply(p)}
          >
            {p.kind === 'chat' ? copy.useChat : copy.useEmbedding}
          </button>
        )}
      </div>
      {confirm === 'profile' && renderConfirm()}
    </div>
  )
  const renderProfile = (p: LocalModelProfile) => {
    const view = snapshot?.runtimes.find((r) => r.id === p.id),
      state = view?.state ?? 'stopped',
      running = ['starting', 'running', 'stopping'].includes(state),
      assigned = isDefault(p),
      startHint = !p.modelPath
        ? copy.startNeedsModel
        : !draft?.executablePath
          ? copy.startNeedsRuntime
          : dirty
            ? copy.startNeedsSave
            : undefined,
      useHint = state !== 'running' ? copy.useNeedsRunning : dirty ? copy.useNeedsSave : undefined
    return (
      <div key={p.id}>
        <article
          className={`lm-model-row${editorOpen && p.id === selected ? ' is-selected' : ''}`}
          aria-label={p.name}
        >
          <div className="lm-model-identity">
            <button
              type="button"
              className="lm-model-name"
              aria-label={`${copy.editModel}: ${p.name}`}
              title={`${copy.editModel}: ${p.name}`}
              aria-expanded={editorOpen && p.id === selected}
              onClick={() => showEditor(p.id)}
            >
              <span>{p.name}</span>
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
                aria-hidden="true"
              >
                <path d="m10.8 2.3 2.9 2.9M3 10l7.2-7.2a1.4 1.4 0 0 1 2 0l1 1a1.4 1.4 0 0 1 0 2L6 13l-3.7.7Z" />
              </svg>
            </button>
            <span className="lm-model-meta">
              {p.kind === 'chat' ? copy.chatModel : copy.embeddingModel}
              <span aria-hidden="true"> · </span>
              <span className={`lm-state lm-state-${state}`}>{copy[state]}</span>
              {assigned && <span className="lm-default-badge">{copy.defaultModel}</span>}
              <span aria-hidden="true"> · </span>
              <bdi>{p.modelPath ? shortPath(p.modelPath) : copy.noModelFile}</bdi>
              <span aria-hidden="true"> · </span>
              <span dir="ltr">
                {copy.port} {p.port}
              </span>
            </span>
          </div>
          <div className="lm-row-actions">
            <button
              type="button"
              className="set-btn"
              disabled={busy}
              aria-expanded={editorOpen && p.id === selected}
              onClick={() => showEditor(p.id)}
            >
              {copy.edit}
            </button>
            <button
              type="button"
              className="set-btn"
              disabled={
                busy ||
                (running ? state === 'stopping' : dirty || !p.modelPath || !draft?.executablePath)
              }
              title={running ? undefined : startHint}
              onClick={() =>
                void perform(async () =>
                  accept(await window.nawaLocalModels.control(running ? 'stop' : 'start', p.id)),
                )
              }
            >
              {running ? copy.stop : copy.start}
            </button>
            {!assigned && (
              <button
                type="button"
                className="set-btn"
                disabled={busy || dirty || applyBlocked || state !== 'running'}
                title={useHint}
                onClick={() => void apply(p)}
              >
                {p.kind === 'chat' ? copy.useChat : copy.useEmbedding}
              </button>
            )}
          </div>
          {view?.error && (
            <p className="lm-error lm-row-error" role="alert">
              {view.error}
            </p>
          )}
        </article>
        {editorOpen && p.id === selected && renderEditor(p)}
      </div>
    )
  }
  const profileGroups = [
    {
      kind: 'chat' as const,
      label: copy.localChatProfiles,
      addLabel: copy.addChat,
      empty: copy.noLocalChat,
    },
    {
      kind: 'embedding' as const,
      label: copy.localEmbeddingProfiles,
      addLabel: copy.addEmbedding,
      empty: copy.noLocalEmbedding,
    },
  ]
  return (
    <section className="lm-settings" aria-label={copy.title}>
      <h3 className="set-pane-title">{copy.title}</h3>
      <div id={`${id}-current`} className="lm-step-block">
        <div className="lm-step-heading">
          <h4>{copy.currentModels}</h4>
          <p className="lm-hint">{copy.currentModelsHint}</p>
        </div>
        <div className="lm-connections">
          <section className="lm-connection-card" aria-labelledby={`${id}-chat-title`}>
            <div className="lm-card-top">
              <div className="lm-card-label" id={`${id}-chat-title`}>
                {copy.chatModel}
              </div>
              <span className={`lm-status-chip${configuredChat ? ' is-ready' : ''}`}>
                {configuredChat ? copy.configured : copy.notSetUp}
              </span>
            </div>
            <strong className="lm-current-model">
              {currentChat?.model ? currentChat.name : copy.notConfigured}
            </strong>
            <span className="lm-card-detail">
              <bdi>
                {currentChat?.model
                  ? currentChat.baseUrl || copy.chatDescription
                  : copy.chatDescription}
              </bdi>
            </span>
            <button
              type="button"
              className="set-btn"
              aria-expanded={connectionEditor === 'chat'}
              aria-controls={`${id}-chat-editor`}
              disabled={busy || remoteEditing}
              onClick={() => openConnection('chat')}
            >
              {copy.configureChat}
            </button>
          </section>
          <section className="lm-connection-card" aria-labelledby={`${id}-embedding-title`}>
            <div className="lm-card-top">
              <div className="lm-card-label" id={`${id}-embedding-title`}>
                {copy.embeddingModel}
              </div>
              <span className={`lm-status-chip${configuredEmbedding ? ' is-ready' : ''}`}>
                {configuredEmbedding ? copy.configured : copy.notSetUp}
              </span>
            </div>
            <strong className="lm-current-model">{embeddingName || copy.notConfigured}</strong>
            <span className="lm-card-detail">
              <bdi>
                {currentEmbedding?.backend === 'myagent'
                  ? currentEmbedding.serverUrl
                  : currentEmbedding?.backend !== 'native' &&
                      currentEmbedding?.model &&
                      currentEmbedding.baseUrl
                    ? currentEmbedding.baseUrl
                    : copy.embeddingDescription}
              </bdi>
            </span>
            <button
              type="button"
              className="set-btn"
              aria-expanded={connectionEditor === 'embedding'}
              aria-controls={`${id}-embedding-editor`}
              disabled={busy || remoteEditing}
              onClick={() => openConnection('embedding')}
            >
              {copy.configureEmbedding}
            </button>
          </section>
        </div>
      </div>
      {dirty && !editorOpen && (
        <div className="lm-pending">
          <span>{copy.unsaved}</span>
          <button
            type="button"
            className="set-btn primary"
            disabled={busy}
            onClick={() => void perform(() => save())}
          >
            {copy.save}
          </button>
          <button type="button" className="set-btn" disabled={busy} onClick={discardDraft}>
            {copy.discardChanges}
          </button>
        </div>
      )}
      {notice && (
        <p className="lm-notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="lm-error" role="alert">
          {error}
        </p>
      )}
      {!window.nawaLocalModels && (
        <p className="lm-error" role="alert">
          {copy.bridgeUnavailable}
        </p>
      )}
      <div className="lm-tabs" role="tablist" aria-label={copy.sections} onKeyDown={onTabKeyDown}>
        {(
          [
            ['local', copy.tabLocal],
            ['cloud', copy.tabCloud],
            ['setup', copy.tabSetup],
          ] as const
        ).map(([tab, label]) => (
          <button
            key={tab}
            type="button"
            role="tab"
            id={`${id}-tab-${tab}`}
            aria-selected={sectionTab === tab}
            aria-controls={`${id}-panel-${tab}`}
            className={`lm-tab${sectionTab === tab ? ' is-active' : ''}`}
            onClick={() => selectTab(tab)}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${id}-panel-local`}
        aria-labelledby={`${id}-tab-local`}
        hidden={sectionTab !== 'local'}
      >
        <section
          id={`${id}-local`}
          className="lm-local-section"
          aria-labelledby={`${id}-local-title`}
        >
          <div className="lm-section-heading">
            <div>
              <h4 id={`${id}-local-title`}>{copy.localModels}</h4>
              <p className="lm-hint">{copy.localDescription}</p>
            </div>
            <button type="button" className="set-btn" disabled={busy} onClick={openDownloads}>
              {copy.downloadModel}
            </button>
            <button
              type="button"
              className="set-btn"
              disabled={busy || remoteEditing || !draft}
              onClick={() => add()}
            >
              {copy.addModel}
            </button>
          </div>
          {!draft?.profiles.length && <p className="lm-empty">{copy.empty}</p>}
          {profileGroups.map((group) => {
            const groupProfiles = (draft?.profiles ?? []).filter((p) => p.kind === group.kind),
              target = groupProfiles.find((p) => p.id === selected) ?? groupProfiles[0],
              targetState = snapshot?.runtimes.find((r) => r.id === target?.id)?.state ?? 'stopped',
              targetRunning = ['starting', 'running', 'stopping'].includes(targetState)
            return (
              <div className="lm-profile-group" key={group.kind}>
                <div className="lm-group-heading">
                  <h5>{group.label}</h5>
                  <span className="lm-status-chip">{groupProfiles.length}</span>
                </div>
                <div className="lm-run-toolbar">
                  <label className="lm-run-select">
                    <span>{copy.profiles}</span>
                    <select
                      className="set-input"
                      aria-label={`${copy.profiles}: ${group.kind === 'chat' ? copy.chatModel : copy.embeddingModel}`}
                      value={target?.id ?? ''}
                      disabled={busy || !groupProfiles.length}
                      onChange={(e) => setSelected(e.target.value)}
                    >
                      {!groupProfiles.length && <option value="">{copy.selectProfile}</option>}
                      {groupProfiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="set-btn"
                    aria-label={`${targetRunning ? copy.stop : copy.start}: ${target?.name ?? ''}`}
                    disabled={
                      !target ||
                      busy ||
                      (targetRunning
                        ? targetState === 'stopping'
                        : dirty || !target.modelPath || !draft?.executablePath)
                    }
                    title={
                      targetRunning || !target
                        ? undefined
                        : !target.modelPath
                          ? copy.startNeedsModel
                          : !draft?.executablePath
                            ? copy.startNeedsRuntime
                            : dirty
                              ? copy.startNeedsSave
                              : undefined
                    }
                    onClick={() =>
                      target &&
                      void perform(async () =>
                        accept(
                          await window.nawaLocalModels.control(
                            targetRunning ? 'stop' : 'start',
                            target.id,
                          ),
                        ),
                      )
                    }
                  >
                    {targetRunning ? copy.stop : copy.start}
                  </button>
                  <button
                    type="button"
                    className="set-btn"
                    aria-label={`${copy.configure}: ${target?.name ?? ''}`}
                    disabled={!target || busy}
                    onClick={() => target && showEditor(target.id)}
                  >
                    {copy.configure}
                  </button>
                  <button
                    type="button"
                    className="set-btn"
                    disabled={busy || remoteEditing || !draft}
                    onClick={() => add(group.kind)}
                  >
                    {group.addLabel}
                  </button>
                </div>
                {!groupProfiles.length && <p className="lm-hint">{group.empty}</p>}
                <div className="lm-model-list">{groupProfiles.map(renderProfile)}</div>
              </div>
            )
          })}
          {!!draft?.profiles.length && (
            <button
              type="button"
              className="set-btn lm-refresh"
              disabled={busy}
              onClick={() =>
                dirty
                  ? setConfirm('refresh')
                  : void perform(async () => accept(await window.nawaLocalModels.inspect(), true))
              }
            >
              {copy.refresh}
            </button>
          )}
          {confirm && confirm !== 'profile' && renderConfirm()}
        </section>
      </div>
      <div
        role="tabpanel"
        id={`${id}-panel-cloud`}
        aria-labelledby={`${id}-tab-cloud`}
        hidden={sectionTab !== 'cloud'}
      >
        <div
          className="lm-connection-editor"
          id={`${id}-chat-editor`}
          hidden={connectionEditor !== 'chat'}
        >
          {visited.has('chat') && chat}
        </div>
        <div
          className="lm-connection-editor"
          id={`${id}-embedding-editor`}
          hidden={connectionEditor !== 'embedding'}
        >
          {visited.has('embedding') && (
            <RagSettings key={embeddingVersion} compact suspended={busy || embeddingSuspended} />
          )}
        </div>
        <div id={`${id}-remote`} className="lm-step-block">
          <p className="lm-step-eyebrow">{copy.remoteStep}</p>
          <RemoteModelsSettings
            blocked={applyBlocked || dirty || localBusy || setupRunning}
            embedding={currentEmbedding}
            onEmbeddingApplied={(settings) => {
              setCurrentEmbedding(settings)
              setEmbeddingVersion((value) => value + 1)
            }}
            onEditingChange={setRemoteEditing}
            onWorkingChange={setRemoteWorking}
          />
        </div>
      </div>
      <div
        role="tabpanel"
        id={`${id}-panel-setup`}
        aria-labelledby={`${id}-tab-setup`}
        hidden={sectionTab !== 'setup'}
      >
        {setupVisited && (
          <>
            <section className="lm-setup-block" aria-labelledby={`${id}-setup-title`}>
              <h4 id={`${id}-setup-title`}>{runtimeSetupStrings[lang].summary}</h4>

              <RuntimeSetupPanel
                blocked={applyBlocked || dirty || localBusy || remoteEditing || remoteWorking}
                onBusyChange={setSetupRunning}
                onChanged={() => {
                  void window.nawaLocalModels
                    ?.inspect()
                    .then((next) => accept(next, true))
                    .catch((cause) => setError(String(cause)))
                }}
              />
            </section>
            <div id={`${id}-downloads`} className="lm-downloads-block">
              <ModelDownloads
                snapshot={snapshot}
                copy={copy}
                busy={busy}
                downloading={downloading}
                perform={perform}
                download={download}
                assign={(path, target) => {
                  selectTab('local')
                  if (!target) add('chat', path)
                  else {
                    setDraft(
                      (value) =>
                        value && {
                          ...value,
                          profiles: value.profiles.map((p) => {
                            if (p.id !== target) return p
                            const autoNamed =
                              p.name === copy.chatModel ||
                              p.name === copy.embeddingModel ||
                              p.name === modelName(p.modelPath)
                            return {
                              ...p,
                              modelPath: path,
                              name: autoNamed ? modelName(path) || p.name : p.name,
                            }
                          }),
                        },
                    )
                    showEditor(target)
                  }
                }}
                remove={(path) => setConfirm({ model: path })}
              />
              {confirm && typeof confirm === 'object' && renderConfirm()}
            </div>
            {snapshot && ['downloading', 'failed'].includes(snapshot.download.state) && (
              <div className="lm-download" role="status">
                <span>
                  {copy.downloadStatus}: {copy[snapshot.download.state]} {snapshot.download.name}
                </span>
                {snapshot.download.total > 0 && (
                  <progress
                    aria-label={copy.downloadStatus}
                    value={snapshot.download.received}
                    max={snapshot.download.total}
                  />
                )}
                <small>
                  {(snapshot.download.received / 1024 ** 3).toFixed(2)} /{' '}
                  {(snapshot.download.total / 1024 ** 3).toFixed(2)} GiB
                </small>
                {downloading && (
                  <button
                    type="button"
                    className="set-btn"
                    onClick={() =>
                      void window.nawaLocalModels.cancelDownload().catch((e) => setError(String(e)))
                    }
                  >
                    {copy.cancel}
                  </button>
                )}
                {snapshot.download.error && <p className="lm-error">{snapshot.download.error}</p>}
              </div>
            )}
            <section className="lm-setup-block" aria-labelledby={`${id}-binary-title`}>
              <h4 id={`${id}-binary-title`}>{copy.runtimeSetup}</h4>

              <label className="lm-field">
                <span>{copy.executable}</span>
                <div className="lm-input-action">
                  <input
                    className="set-input"
                    aria-label={copy.executable}
                    dir="ltr"
                    disabled={busy || anyActive}
                    value={draft?.executablePath ?? ''}
                    onChange={(e) =>
                      setDraft((value) => value && { ...value, executablePath: e.target.value })
                    }
                  />
                  <button
                    type="button"
                    className="set-btn"
                    disabled={busy || anyActive}
                    onClick={() => void choose('engine')}
                  >
                    {copy.browse}
                  </button>
                </div>
              </label>
              {!!snapshot?.engines.length && (
                <label className="lm-field">
                  <span>{copy.installed}</span>
                  <select
                    className="set-input"
                    disabled={busy || anyActive}
                    value=""
                    onChange={(e) =>
                      setDraft((value) => value && { ...value, executablePath: e.target.value })
                    }
                  >
                    <option value="">{copy.selectEngine}</option>
                    {snapshot.engines.map((path) => (
                      <option key={path}>{path}</option>
                    ))}
                  </select>
                </label>
              )}
              <p className="lm-hint">{copy.sharedRuntime}</p>
            </section>
          </>
        )}
      </div>
    </section>
  )
}
