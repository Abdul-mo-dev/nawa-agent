import { chatError } from '@nawa/ui/chat-feedback'
import { computerPrerequisites } from '../../../shared/computer-use'
import { mcpLabels } from './mcp-labels'
import type { McpInventoryItem } from '../../../shared/general-agent-api'
import { useEffect, useRef, useState } from 'react'
import type { AgentStreamHandle } from '@nawa/agent-core'
import {
  specialistInstructionsLimit,
  specialistNameLimit,
  type Specialist,
  type SpecialistDraft,
} from '../../../shared/specialist'
import { createShellTransport } from '../ai/transport'
import { Icon } from '../explorer/Icons'
import { PanelDialog } from '../explorer/PanelDialog'
import { useI18n } from '../locale'
import { creatorLabels } from './creator-labels'
import {
  creatorRequest,
  readBuilderReply,
  type CreatorMessage,
  type CreatorMode,
} from './creator-chat'
import './agent-creator.css'
import { capabilityKeys, defaultCapabilities } from '../../../shared/agent-capabilities'
import { engineLabels } from './engine-labels'
import { useFileTest } from './use-file-test'

interface Props {
  initial?: Specialist
  active: boolean
  onClose(): void
  onSave(agent: Specialist): void
  onDelete(id: string): void
  onOpen(id: string): void
}

const blank: SpecialistDraft = { name: '', instructions: '' }

export function AgentCreator({ initial, active, onClose, onSave, onDelete, onOpen }: Props) {
  const { lang } = useI18n()
  const t = creatorLabels[lang]
  const labels = engineLabels[lang]
  const fileTest = useFileTest()
  const [caps, setCaps] = useState(initial?.capabilities ?? defaultCapabilities)
  const api = window.nawaGeneralAgent
  const [access, setAccess] = useState<SpecialistDraft['mcpAccess']>(
    initial ? initial.mcpAccess : {},
  )
  const [servers, setServers] = useState<McpInventoryItem[]>([])
  const mcp = mcpLabels[lang]
  useEffect(() => {
    if (!caps.includes('mcp') || !active) return
    let live = true
    void api
      ?.mcpInventory?.()
      .then((data) => {
        if (live) setServers(data.servers.filter((server) => !server.disabled))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [active, api, caps])
  const [saved, setSaved] = useState(initial)
  const [draft, setDraft] = useState<SpecialistDraft>(initial ?? blank)
  const [build, setBuild] = useState<CreatorMessage[]>([])
  const [test, setTest] = useState<CreatorMessage[]>([])
  const [inputs, setInputs] = useState({ build: '', test: '' })
  const [pending, setPending] = useState<{ mode: CreatorMode; text: string; delta: string }>()
  const [working, setWorking] = useState(false)
  const [confirm, setConfirm] = useState<'delete' | 'discard'>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const current = useRef<{ handle?: AgentStreamHandle } | null>(null)
  const dirty =
    JSON.stringify(access) !== JSON.stringify(saved ? saved.mcpAccess : {}) ||
    JSON.stringify(caps) !== JSON.stringify(saved?.capabilities ?? defaultCapabilities) ||
    draft.name !== (saved?.name ?? '') ||
    draft.instructions !== (saved?.instructions ?? '')
  const invalidTools =
    caps.includes('mcp') &&
    servers.some((server) => {
      const selected = access?.[server.name]
      const policy = server.computer
      return (
        policy &&
        selected?.some((tool) => computerPrerequisites(policy.engine, tool, selected).length > 0)
      )
    })
  const valid = !!draft.name.trim() && !!draft.instructions.trim()
  const busy = !!pending || working

  useEffect(
    () => () => {
      const job = current.current
      current.current = null
      job?.handle?.cancel()
    },
    [],
  )
  function stop() {
    if (fileTest.enabled) {
      fileTest.clear()
      setTest([])
    }
    const job = current.current
    current.current = null
    job?.handle?.cancel()
    setPending(undefined)
  }
  function change(next: SpecialistDraft) {
    fileTest.clear()
    setDraft(next)
    setTest([])
    setNotice('')
    setError('')
  }
  async function send(mode: CreatorMode) {
    const text = inputs[mode].trim()
    if (current.current || busy || !text || (mode === 'test' && !valid)) return
    const job: { handle?: AgentStreamHandle } = {}
    current.current = job
    setError('')
    setNotice('')
    setPending({ mode, text, delta: '' })
    const fail = (reason: string) => {
      if (current.current !== job) return
      current.current = null
      setPending(undefined)
      setError(reason === t.empty || reason === t.invalid ? reason : chatError(lang, reason))
    }
    try {
      const settings = await window.aiOffice.getAiSettings()
      if (current.current !== job) return
      // A fresh transport prevents retained provider sessions from crossing between the two chats.
      const transport = createShellTransport(
        () => settings,
        () => lang,
      )
      let answer = ''
      const history = mode === 'build' ? build : test
      if (mode === 'test' && fileTest.enabled) {
        await fileTest.run(
          transport,
          draft,
          caps,
          test,
          text,
          (delta) => setPending({ mode, text, delta }),
          (answer) => {
            if (current.current !== job) return
            if (!answer.trim()) return fail(t.empty)
            setTest([...test, { role: 'user', text }, { role: 'assistant', text: answer }])
            setInputs((prev) => ({ ...prev, test: '' }))
            setPending(undefined)
            current.current = null
          },
          fail,
        )
        return
      }
      job.handle = transport.stream(creatorRequest(mode, draft, history, text), {
        onDelta(delta) {
          if (current.current !== job) return
          answer += delta
          if (mode === 'test') setPending({ mode, text, delta: answer })
        },
        onToolCall() {
          fail(t.invalid)
          job.handle?.cancel()
        },
        onError: fail,
        onDone() {
          if (current.current !== job) return
          if (!answer.trim()) return fail(t.empty)
          const user: CreatorMessage = { role: 'user', text }
          if (mode === 'build') {
            try {
              const parsed = readBuilderReply(answer)
              if (parsed.draft) change(parsed.draft)
              setBuild([...build, user, { role: 'assistant', text: parsed.reply || t.updated }])
            } catch {
              return fail(t.invalid)
            }
          } else setTest([...test, user, { role: 'assistant', text: answer.trim() }])
          setInputs((prev) => ({ ...prev, [mode]: '' }))
          setPending(undefined)
          current.current = null
        },
      })
    } catch (reason) {
      fail(String(reason))
    }
  }

  async function commit(action: 'save' | 'start' | 'delete') {
    if (busy) return
    setWorking(true)
    setError('')
    setNotice('')
    setConfirm(undefined)
    try {
      if (action === 'delete') {
        if (!saved) return
        await api.deleteSpecialist(saved.id)
        onDelete(saved.id)
        onClose()
        return
      }
      let agent = saved
      if (!agent || dirty) {
        agent = await api.saveSpecialist(
          {
            name: draft.name,
            instructions: draft.instructions,
            capabilities: caps,
            ...(access && { mcpAccess: access }),
          },
          saved?.id,
        )
        setSaved(agent)
        setCaps(agent.capabilities ?? defaultCapabilities)
        setDraft(agent)
        onSave(agent)
        setNotice(t.savedNotice)
      }
      if (action === 'start') {
        const chat = await api.startSpecialist(agent.id)
        onClose()
        onOpen(chat.id)
      }
    } catch (reason) {
      setError(chatError(lang, reason))
    } finally {
      setWorking(false)
    }
  }
  const requestClose = () => {
    if (working) return
    if (confirm) {
      setConfirm(undefined)
      return
    }
    if (dirty || inputs.build.trim() || pending) setConfirm('discard')
    else onClose()
  }
  const thread = (mode: CreatorMode) => {
    const testing = mode === 'test'
    const sending = pending?.mode === mode
    const locked = working || !!confirm || !!pending || (testing && !valid)
    return (
      <CreatorThread
        mode={mode}
        name={testing ? draft.name : t.creator}
        messages={testing ? test : build}
        pending={sending ? pending : undefined}
        value={sending ? '' : inputs[mode]}
        locked={locked}
        onInput={(text) => setInputs((prev) => ({ ...prev, [mode]: text }))}
        onSubmit={() => void send(mode)}
        onStop={stop}
        ready={valid}
      />
    )
  }

  return (
    <PanelDialog
      open={active}
      title={t.title}
      className="agent-creator"
      closeDisabled={working}
      onClose={requestClose}
      footer={
        <>
          {error && <div role="alert">{error}</div>}
          {confirm ? (
            <>
              <span>{confirm === 'delete' ? t.deleteQuestion : t.discardQuestion}</span>
              <button className="set-btn" onClick={() => setConfirm(undefined)}>
                {t.cancel}
              </button>
              <button
                className="set-btn creator-danger"
                onClick={() => (confirm === 'delete' ? void commit('delete') : onClose())}
              >
                {confirm === 'delete' ? t.remove : t.discard}
              </button>
            </>
          ) : (
            <>
              {saved && (
                <button
                  className="set-btn creator-danger"
                  disabled={busy}
                  onClick={() => setConfirm('delete')}
                >
                  {t.remove}
                </button>
              )}
              <span role="status">{notice}</span>
              <button
                className="set-btn primary"
                disabled={busy || !valid || !dirty || invalidTools}
                onClick={() => void commit('save')}
              >
                {t.save}
              </button>
              {saved && !dirty && (
                <button
                  className="set-btn"
                  disabled={busy || invalidTools}
                  onClick={() => void commit('start')}
                >
                  {t.start}
                </button>
              )}
            </>
          )}
        </>
      }
    >
      <div className="creator-columns" onContextMenu={(event) => event.stopPropagation()}>
        <section>
          <h3>
            <Icon name="sparkles" />
            {t.build}
          </h3>
          {thread('build')}
          <label>
            {t.name}
            <input
              dir="auto"
              disabled={busy || !!confirm}
              value={draft.name}
              maxLength={specialistNameLimit}
              onChange={(event) => change({ ...draft, name: event.target.value })}
            />
          </label>
          <label>
            {t.instructions}
            <textarea
              dir="auto"
              disabled={busy || !!confirm}
              rows={4}
              maxLength={specialistInstructionsLimit}
              value={draft.instructions}
              onChange={(event) => change({ ...draft, instructions: event.target.value })}
            />
          </label>
          <details className="creator-caps" open={invalidTools || undefined}>
            <summary>
              {labels.capabilities} · {caps.length}/{capabilityKeys.length}
            </summary>
            <fieldset disabled={busy || !!confirm}>
              {capabilityKeys.map((key) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={caps.includes(key)}
                    disabled={(key === 'search' || key === 'analysis') && !caps.includes('read')}
                    onChange={(e) => {
                      const selected = e.target.checked
                      setCaps(
                        capabilityKeys.filter((item) =>
                          item === key
                            ? selected
                            : caps.includes(item) &&
                              !(
                                key === 'read' &&
                                !selected &&
                                (item === 'search' || item === 'analysis')
                              ),
                        ),
                      )
                      change(draft)
                    }}
                  />
                  {labels[key]}
                </label>
              ))}
            </fieldset>
            <p>{labels.sourceScope}</p>
            {caps.includes('mcp') && (
              <fieldset disabled={busy || !!confirm}>
                {access === undefined && (
                  <button className="set-btn" type="button" onClick={() => setAccess({})}>
                    {mcp.all} · {mcp.selected}
                  </button>
                )}
                {access && (
                  <>
                    <p>
                      {mcp.selected} · {mcp.choose}
                    </p>
                    {servers.map((server) => {
                      const name = server.name
                      const enabled = Object.hasOwn(access, name)
                      const tools = enabled ? access[name] : null
                      return (
                        <div key={name}>
                          <label>
                            <input
                              type="checkbox"
                              checked={enabled}
                              onChange={(e) => {
                                const next = { ...access }
                                if (e.target.checked) next[name] = null
                                else delete next[name]
                                setAccess(next)
                              }}
                            />
                            {name}
                          </label>
                          {enabled && (
                            <label>
                              <input
                                type="checkbox"
                                checked={tools === null}
                                onChange={(e) =>
                                  setAccess({ ...access, [name]: e.target.checked ? null : [] })
                                }
                              />
                              {mcp.allTools}
                            </label>
                          )}
                          {tools &&
                            server.computer &&
                            tools.map((tool) => {
                              const missing = computerPrerequisites(
                                server.computer!.engine,
                                tool,
                                tools,
                              )
                              return missing.length ? (
                                <p key={tool} role="alert">
                                  <bdi>{tool}</bdi> {mcp.requires} <bdi>{missing.join(', ')}</bdi>.{' '}
                                  {mcp.removeAction}
                                </p>
                              ) : null
                            })}
                          {tools && !server.checked && <p>{mcp.unchecked}</p>}
                          {tools && server.catalogComplete === false && <p>{mcp.partial}</p>}
                          {tools &&
                            [...new Set([...tools, ...server.tools.map((tool) => tool.name)])].map(
                              (tool) => (
                                <label key={tool}>
                                  <input
                                    type="checkbox"
                                    checked={tools.includes(tool)}
                                    onChange={(e) =>
                                      setAccess({
                                        ...access,
                                        [name]: e.target.checked
                                          ? [...tools, tool]
                                          : tools.filter((value) => value !== tool),
                                      })
                                    }
                                  />
                                  {tool}
                                </label>
                              ),
                            )}
                        </div>
                      )
                    })}
                  </>
                )}
              </fieldset>
            )}
            <p>{labels.scope}</p>
          </details>
        </section>
        <section>
          <h3>
            <Icon name="chat" />
            {t.test}
            <button
              className="set-btn"
              disabled={busy || (!test.length && !fileTest.hasFiles) || !!confirm}
              onClick={() => {
                fileTest.clear()
                setTest([])
                setInputs((prev) => ({ ...prev, test: '' }))
              }}
            >
              {t.reset}
            </button>
          </h3>
          <label className="creator-mode">
            <input
              type="checkbox"
              checked={fileTest.enabled}
              disabled={busy || !!confirm}
              onChange={(event) => {
                fileTest.clear()
                setTest([])
                setError('')
                fileTest.setEnabled(event.target.checked)
              }}
            />
            {labels.fileTest}
          </label>
          {fileTest.enabled ? fileTest.panel : <p>{t.preview}</p>}
          {thread('test')}
        </section>
      </div>
    </PanelDialog>
  )
}

function CreatorThread({
  mode,
  name,
  messages,
  pending,
  value,
  locked,
  onInput,
  onSubmit,
  onStop,
  ready,
}: {
  mode: CreatorMode
  name: string
  messages: CreatorMessage[]
  pending?: { text: string; delta: string }
  value: string
  locked: boolean
  onInput(value: string): void
  onSubmit(): void
  onStop(): void
  ready: boolean
}) {
  const { lang } = useI18n()
  const t = creatorLabels[lang]
  const log = useRef<HTMLDivElement>(null)
  const testing = mode === 'test'
  const hint = testing ? t.sample : t.describe
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [messages, pending])
  return (
    <>
      <div ref={log} className="creator-thread" role="log" aria-label={testing ? t.test : t.build}>
        {!messages.length &&
          !pending &&
          (testing ? (
            <p>{ready ? name : t.ready}</p>
          ) : (
            <>
              <p>{t.intro}</p>
              <button
                type="button"
                className="creator-example"
                disabled={locked}
                onClick={() => onInput(t.example)}
              >
                {t.example}
              </button>
            </>
          ))}
        {messages.map((message, i) => (
          <div key={i} className={'creator-' + message.role}>
            <strong>{message.role === 'user' ? t.you : name}</strong>
            <div dir="auto">{message.text}</div>
          </div>
        ))}
        {pending && (
          <>
            <div className="creator-user">
              <strong>{t.you}</strong>
              <div dir="auto">{pending.text}</div>
            </div>
            <div className="creator-assistant" dir="auto">
              {pending.delta || t.thinking}
            </div>
          </>
        )}
      </div>
      <form
        className="creator-composer"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <textarea
          dir="auto"
          rows={2}
          maxLength={12000}
          placeholder={hint}
          aria-label={hint}
          readOnly={locked}
          value={value}
          onChange={(e) => onInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              if (!locked) onSubmit()
            }
          }}
        />
        {pending ? (
          <button className="set-btn" type="button" onClick={onStop}>
            {t.stop}
          </button>
        ) : (
          <button className="set-btn primary" type="submit" disabled={locked || !value.trim()}>
            {t.generate}
          </button>
        )}
      </form>
    </>
  )
}
