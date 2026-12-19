import { useEffect, useState } from 'react'
import { useI18n } from '../locale'
import { generalAgentLabels } from '../general-agent/labels'
import { historyPrefix, mergeHistoryPrefix, type UnifiedHistoryRow } from '../history/history-query'
import { Icon } from './Icons'
import { explorerText } from './strings'

interface Props {
  active: boolean
  revision: number
  onWorkspace(): void
  onAgent(): void
  onOpenWorkspace(id: string): void
  onOpenAgent(id: string): void
}

export function HomeDashboard({
  active,
  revision,
  onWorkspace,
  onAgent,
  onOpenWorkspace,
  onOpenAgent,
}: Props) {
  const { lang, dateLocale } = useI18n()
  const t = explorerText(lang)
  const labels = generalAgentLabels(lang)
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
        window.nawaHistory?.list
          ? historyPrefix((offset) => window.nawaHistory.list({ view: 'active', offset }), 6)
          : Promise.resolve({ conversations: [], total: 0 }),
        agent?.query
          ? agent.query({ view: 'active', limit: 6 })
          : agent?.list
            ? agent
                .list()
                .then((rows) => ({
                  conversations: rows.filter((row) => !row.archivedAt && !row.trashedAt),
                  total: rows.length,
                }))
            : Promise.resolve({ conversations: [], total: 0 }),
      ])
      if (!alive || request !== sequence) return
      const [workspace, general] = results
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
      <section className="ex-home-agent-cards" aria-label={t('agents')}>
        <button type="button" className="ex-home-agent-card" onClick={onWorkspace}>
          <Icon name="folder" size={27} />
          <span>
            <strong>{labels.workspace}</strong>
            <small>{t('workspaceCardHelp')}</small>
          </span>
          <Icon name="right" size={18} />
        </button>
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
