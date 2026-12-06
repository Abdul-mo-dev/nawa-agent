import { useEffect, useState } from 'react'
import type { RecentEntry } from '../../../shared/home-api'
import type { AgentChatSummary } from '../../../shared/general-agent-api'
import { useI18n } from '../locale'
import { generalAgentLabels } from '../general-agent/labels'
import { Icon, DocumentIcon } from '../explorer/Icons'
import { explorerText } from '../explorer/strings'
import { PatternBlankSpace } from '../appearance/EmptySpacePattern'

export function HomeScreen({
  sessions,
  revision,
  busy,
  onFolder,
  onNewDocument,
  onBrowse,
  onFile,
  onAgent,
  onFiles,
}: {
  sessions: AgentChatSummary[]
  revision: number
  busy: boolean
  onFolder(): void
  onNewDocument(): void
  onBrowse(): void
  onFile(path: string): void
  onAgent(id: string | null): void
  onFiles(kind: 'starred' | 'recent'): void
}) {
  const { lang } = useI18n()
  const t = explorerText(lang)
  const a = generalAgentLabels(lang)
  const [lists, setLists] = useState<{ recent: RecentEntry[]; starred: RecentEntry[] }>({
    recent: [],
    starred: [],
  })
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setError('')
    Promise.all([window.aiOffice.recents({ limit: 6 }), window.aiOffice.starred({ limit: 6 })])
      .then(([recent, starred]) => {
        if (live) setLists({ recent: recent.entries, starred: starred.entries })
      })
      .catch((e) => {
        if (live) setError(String(e instanceof Error ? e.message : e))
      })
    return () => {
      live = false
    }
  }, [revision, attempt])
  const files = (kind: 'recent' | 'starred') => {
    const entries = lists[kind]
    if (!entries.length) return null
    return (
      <section className="ex-home-section">
        <header>
          <h2>{t(kind === 'recent' ? 'recentFiles' : 'starred')}</h2>
          <button className="ex-home-link" onClick={() => onFiles(kind)}>
            {t('viewAll')}
          </button>
        </header>
        <ul>
          {entries.map((file) => (
            <li key={file.path}>
              <button
                type="button"
                onClick={() => onFile(file.path)}
                title={file.path}
                disabled={file.missing}
              >
                <DocumentIcon ext={file.ext} size={22} />
                <span className="ex-home-detail">
                  <bdi>{file.name}</bdi>
                  <small>
                    <bdi>{file.path}</bdi>
                  </small>
                </span>
                <small>{file.missing ? t('unavailable') : file.ext.toUpperCase()}</small>
              </button>
            </li>
          ))}
        </ul>
      </section>
    )
  }
  return (
    <div className="ex-home-screen" data-testid="shell-home">
      <div className="ex-home-content">
        <h1>{t('home')}</h1>
        <div className="ex-home-actions">
          <button className="ex-primary" disabled={busy} onClick={onFolder}>
            <Icon name="folder" size={17} />
            {t('openFolder')}
          </button>
          <button className="ex-secondary" onClick={onNewDocument}>
            <Icon name="plus" size={16} />
            {t('newDocument')}
          </button>
          <button className="ex-secondary" onClick={onBrowse}>
            {t('openFile')}
          </button>
          {!!window.nawaGeneralAgent && (
            <button
              className="ex-secondary"
              data-testid="home-new-agent"
              onClick={() => onAgent(null)}
            >
              <Icon name="code" size={16} />
              {a.newChat}
            </button>
          )}
        </div>
        {error && (
          <p role="alert">
            {error} <button onClick={() => setAttempt((n) => n + 1)}>{t('retry')}</button>
          </p>
        )}
        {files('recent')}
        {!!sessions.length && (
          <section className="ex-home-section">
            <header>
              <h2>{a.history}</h2>
            </header>
            <ul>
              {sessions.slice(0, 5).map((session) => (
                <li key={session.id}>
                  <button type="button" title={session.cwd} onClick={() => onAgent(session.id)}>
                    <Icon name="code" />
                    <span className="ex-home-detail">
                      <bdi>{session.title}</bdi>
                      <small>
                        <bdi>{session.cwd}</bdi>
                      </small>
                    </span>
                    {session.runState && (
                      <small>
                        {t(session.runState === 'waiting' ? 'awaitingReview' : 'taskRunning')}
                      </small>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {files('starred')}
      </div>
      <PatternBlankSpace placement="directory" className="ex-home-pattern-space" />
    </div>
  )
}
