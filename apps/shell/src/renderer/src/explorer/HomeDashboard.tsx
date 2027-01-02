import { COMPUTER_SPECIALIST_ID } from '../../../shared/computer-specialist'
import { computerLabels } from '../general-agent/computer-labels'
import { useEffect, useState } from 'react'
import { useI18n } from '../locale'
import { generalAgentLabels } from '../general-agent/labels'
import type { Specialist } from '../../../shared/specialist'
import { AgentCreator } from '../general-agent/AgentCreator'
import { creatorLabels } from '../general-agent/creator-labels'
import { historyPrefix, mergeHistoryPrefix, type UnifiedHistoryRow } from '../history/history-query'
import type { RecentEntry } from '../../../shared/home-api'
import { DocumentIcon, Icon } from './Icons'
import { explorerText } from './strings'

interface Props {
  active: boolean
  revision: number
  onOpenFile(path: string): void
  onRecent(): void
  onAddFolder(): void
  onBrowse(): void
  newChatOpen: boolean
  onNewChat(anchor: HTMLButtonElement): void
  onOpenWorkspace(id: string): void
  onOpenAgent(id: string): void
}

export function HomeDashboard({
  active,
  revision,
  onOpenFile,
  onRecent,
  onAddFolder,
  onBrowse,
  newChatOpen,
  onNewChat,
  onOpenWorkspace,
  onOpenAgent,
}: Props) {
  const { lang, dateLocale } = useI18n()
  const t = explorerText(lang)
  const labels = generalAgentLabels(lang)
  const [files, setFiles] = useState<RecentEntry[]>([])
  const [chats, setChats] = useState<UnifiedHistoryRow[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!active) return
    let alive = true
    let sequence = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      const request = ++sequence
      setLoading(true)
      const agent = window.nawaGeneralAgent
      const results = await Promise.allSettled([
        window.aiOffice.recents?.({ offset: 0, limit: 6 }) ?? Promise.resolve({ entries: [] }),
        window.nawaHistory?.list
          ? historyPrefix((offset) => window.nawaHistory.list({ view: 'active', offset }), 6)
          : Promise.resolve({ conversations: [], total: 0 }),
        agent?.query
          ? agent.query({ view: 'active', limit: 6 })
          : agent?.list
            ? agent.list().then((rows) => ({
                conversations: rows.filter((row) => !row.archivedAt && !row.trashedAt),
                total: rows.length,
              }))
            : Promise.resolve({ conversations: [], total: 0 }),
      ])
      if (!alive || request !== sequence) return
      const [recent, workspace, general] = results
      setFiles(recent.status === 'fulfilled' ? recent.value.entries : [])
      setChats(
        mergeHistoryPrefix(
          workspace.status === 'fulfilled' ? workspace.value.conversations : [],
          general.status === 'fulfilled' ? general.value.conversations : [],
          6,
        ),
      )
      setFailed(results.some((result) => result.status === 'rejected'))
      setLoading(false)
    }
    const schedule = () => {
      clearTimeout(timer)
      timer = setTimeout(() => void refresh(), 200)
    }
    void refresh()
    const offAgent = window.nawaGeneralAgent?.onChanged(schedule)
    const offWorkspace = window.nawaWorkspaceRuns?.onChanged(schedule)
    window.addEventListener('focus', schedule)
    return () => {
      alive = false
      clearTimeout(timer)
      offAgent?.()
      offWorkspace?.()
      window.removeEventListener('focus', schedule)
    }
  }, [active, revision, attempt])

  return (
    <div className="ex-home-dashboard">
      <h1>{t('continueWork')}</h1>
      <div className="ex-quick-actions">
        {window.nawaGeneralAgent && (
          <button
            type="button"
            className="ex-primary"
            aria-haspopup="menu"
            aria-expanded={newChatOpen}
            onClick={(event) => onNewChat(event.currentTarget)}
          >
            <Icon name="chat" />
            {t('newChat')}
          </button>
        )}
        <button
          className="ex-secondary"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            void window.aiOfficeTabs.showNewMenu(Math.round(rect.left), Math.round(rect.bottom))
          }}
        >
          <Icon name="plus" />
          {t('newDocument')}
          <Icon name="down" size={12} />
        </button>
        <button className="ex-secondary" onClick={onBrowse}>
          <Icon name="fileOpen" />
          {t('openFile')}
        </button>
        <button className="ex-secondary" onClick={onAddFolder}>
          <Icon name="folderAdd" />
          {t('add')}
        </button>
      </div>
      <section className="ex-home-recent-chats">
        <header>
          <h2>{t('recentFiles')}</h2>
          <button className="ex-command" onClick={onRecent}>
            {t('viewAll')}
            <Icon name="right" size={14} />
          </button>
        </header>
        {!files.length && !loading && <p>{t('recentEmpty')}</p>}
        <div className="ex-home-chat-list">
          {files.map((file) => (
            <button
              key={file.path}
              className="ex-home-chat"
              title={file.path}
              onClick={() => onOpenFile(file.path)}
            >
              <DocumentIcon ext={file.ext} size={22} />
              <span>
                <strong dir="auto">{file.name}</strong>
                <small dir="auto">{file.path}</small>
              </span>
            </button>
          ))}
        </div>
      </section>
      <section className="ex-home-recent-chats" aria-labelledby="home-recent-chats">
        <h2 id="home-recent-chats">{t('recentChats')}</h2>
        {loading && !chats.length ? (
          <p role="status">{t('loading')}</p>
        ) : !chats.length && !failed ? (
          <p>{t('recentChatsEmpty')}</p>
        ) : (
          <div className="ex-home-chat-list">
            {chats.map((chat) => (
              <button
                type="button"
                key={chat.key}
                className="ex-home-chat"
                title={chat.folder ?? undefined}
                onClick={() =>
                  chat.mode === 'agent' ? onOpenAgent(chat.id) : onOpenWorkspace(chat.id)
                }
              >
                <Icon name={chat.mode === 'agent' ? 'sparkles' : 'chat'} size={18} />
                <span>
                  <strong dir="auto">{chat.title}</strong>
                  <small>{chat.mode === 'agent' ? labels.agent : labels.workspace}</small>
                </span>
                <time dateTime={new Date(chat.updatedAt).toISOString()}>
                  {new Date(chat.updatedAt).toLocaleDateString(dateLocale, {
                    month: 'short',
                    day: 'numeric',
                  })}
                </time>
              </button>
            ))}
          </div>
        )}
        {failed && (
          <div className="ex-home-history-error" role="alert">
            <span>{t('recentChatsError')}</span>
            <button
              type="button"
              className="ex-secondary"
              onClick={() => setAttempt((value) => value + 1)}
            >
              {t('retry')}
            </button>
          </div>
        )}
      </section>
    </div>
  )
}

export function AgentsPage({
  active,
  onAgent,
  onOpenAgent,
}: Pick<Props, 'active' | 'onOpenAgent'> & { onAgent(): void }) {
  const { lang } = useI18n()
  const t = explorerText(lang)
  const labels = generalAgentLabels(lang)
  const [attempt, setAttempt] = useState(0)
  const creator = creatorLabels[lang]
  const [editing, setEditing] = useState<Specialist | 'new'>()
  const [specialists, setSpecialists] = useState<Specialist[]>([])
  const [specialistError, setSpecialistError] = useState('')
  const [starting, setStarting] = useState(false)
  useEffect(() => {
    if (!active || editing || !window.nawaGeneralAgent?.specialists) return
    let live = true
    setSpecialistError('')
    void window.nawaGeneralAgent
      .specialists()
      .then((rows) => {
        if (live) setSpecialists(rows)
      })
      .catch(() => {
        if (live) setSpecialistError(creator.loadError)
      })
    return () => {
      live = false
    }
  }, [active, editing, attempt, creator])
  const startSpecialist = async (id: string) => {
    setStarting(true)
    setSpecialistError('')
    try {
      const chat = await window.nawaGeneralAgent.startSpecialist(id)
      onOpenAgent(chat.id)
    } catch (error) {
      setSpecialistError(String(error))
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="ex-home-dashboard">
      <h1>{t('agents')}</h1>
      <section className="ex-home-agent-cards" aria-label={t('agents')}>
        {window.nawaGeneralAgent && (
          <button type="button" className="ex-home-agent-card" onClick={onAgent}>
            <Icon name="sparkles" size={27} />
            <span>
              <strong>{labels.agent}</strong>
              <small>{t('agentCardHelp')}</small>
            </span>
            <Icon name="right" size={18} />
          </button>
        )}
        {window.nawaGeneralAgent && (
          <button
            type="button"
            className="ex-home-agent-card"
            data-testid="computer-specialist-card"
            disabled={starting}
            onClick={() => void startSpecialist(COMPUTER_SPECIALIST_ID)}
          >
            <Icon name="computer" size={27} />
            <span>
              <strong>{computerLabels[lang].specialist}</strong>
              <small>{computerLabels[lang].specialistHelp}</small>
            </span>
            <Icon name="right" size={18} />
          </button>
        )}
        {window.nawaGeneralAgent && (
          <button
            type="button"
            className="ex-home-agent-card"
            data-testid="agent-creator-card"
            onClick={() => setEditing('new')}
          >
            <Icon name="createAgent" size={27} />
            <span>
              <strong>{creator.title}</strong>
              <small>{creator.help}</small>
            </span>
            <Icon name="right" size={18} />
          </button>
        )}
      </section>
      {editing && (
        <AgentCreator
          active={active}
          initial={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(undefined)}
          onOpen={onOpenAgent}
          onSave={(agent) =>
            setSpecialists((rows) => [agent, ...rows.filter((row) => row.id !== agent.id)])
          }
          onDelete={(id) => setSpecialists((rows) => rows.filter((row) => row.id !== id))}
        />
      )}
      {(specialists.length > 0 || specialistError) && (
        <section className="ex-home-recent-chats" aria-label={creator.saved}>
          <h2>{creator.saved}</h2>
          {specialistError && (
            <div role="alert">
              {specialistError}{' '}
              <button className="ex-secondary" onClick={() => setAttempt((v) => v + 1)}>
                {creator.retry}
              </button>
            </div>
          )}
          <div className="ex-home-chat-list">
            {specialists.map((agent) => (
              <div className="creator-saved" key={agent.id}>
                <button
                  className="ex-home-chat"
                  type="button"
                  disabled={starting}
                  onClick={() => void startSpecialist(agent.id)}
                >
                  <Icon name="sparkles" />
                  <span>
                    <strong dir="auto">{agent.name}</strong>
                    <small>{creator.start}</small>
                  </span>
                </button>
                <button
                  className="ex-secondary"
                  disabled={starting}
                  aria-label={creator.edit + ' ' + agent.name}
                  onClick={() => setEditing(agent)}
                >
                  {creator.edit}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
