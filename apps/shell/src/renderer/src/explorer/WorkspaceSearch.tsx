import { useEffect, useMemo, useRef, useState } from 'react'
import type { FileSearchPage, FileSearchRerank } from '../../../shared/home-api'
import { markText } from '../../../shared/text-marks'
import { useI18n, type StringKey } from '../locale'
import type { SettingsTarget } from '../../../shared/settings-window-api'
import { Icon } from './Icons'
import { explorerText } from './strings'

const FILTERS: { key: string; label: StringKey }[] = [
  { key: 'all', label: 'filterAll' },
  { key: 'docx', label: 'filterDocs' },
  { key: 'xlsx', label: 'filterSheets' },
  { key: 'pptx', label: 'filterSlides' },
  { key: 'pdf', label: 'filterPdf' },
  { key: 'md', label: 'filterMd' },
  { key: 'html', label: 'filterHtml' },
]
const SEARCH_SETTINGS = { section: 'aiMedia', block: 'rerank' } as const

/** Full-text search shares the workspace chrome and never replaces its folder navigation. */
export function WorkspaceSearch({
  active,
  initialQuery,
  backLabel,
  onClose,
  onOpenFile,
  onOpenSettings,
  onSelectForChat,
  canSelectForChat,
}: {
  active: boolean
  initialQuery: string
  backLabel: string
  onClose(): void
  onOpenFile(path: string): void
  onOpenSettings(target: SettingsTarget): void
  onSelectForChat(path: string): void
  canSelectForChat(path: string): boolean
}) {
  const { lang, t: homeText } = useI18n()
  const t = explorerText(lang)
  const [query, setQuery] = useState(initialQuery)
  const [filter, setFilter] = useState('all')
  const [composing, setComposing] = useState(false)
  const [page, setPage] = useState<FileSearchPage | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [rerank, setRerank] = useState<{ key: string; result: FileSearchRerank } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const q = query.trim()
  const currentQuery = useRef('')

  useEffect(
    () =>
      window.aiOffice.onFileSearchSettingsChanged?.(() => {
        // Discard rankings from the old configuration, including any result still in flight.
        setRerank(null)
        setRefresh((value) => value + 1)
      }),
    [],
  )

  useEffect(() => {
    if (!active) return
    const frame = requestAnimationFrame(() => input.current?.focus())
    const keyboard = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        (event.target instanceof Element &&
          event.target.closest('.ex-inspector, .workspace-chat-main, .nawa-panel-dialog')) ||
        document.querySelector('.set-overlay, dialog[open], .ex-menu, .nawa-panel-backdrop')
      )
        return
      if (
        ((event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          !event.shiftKey &&
          ['f', 'e', 'p'].includes(event.key.toLowerCase())) ||
        event.key === 'F3'
      ) {
        event.preventDefault()
        input.current?.focus()
        input.current?.select()
      } else if (event.key === 'F5') {
        event.preventDefault()
        setRefresh((value) => value + 1)
      } else if ((event.altKey && event.key === 'ArrowLeft') || event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('keydown', keyboard)
    }
  }, [active, onClose])

  useEffect(() => {
    if (!active || composing) return
    setError('')
    const nextQuery = JSON.stringify([q, filter])
    if (currentQuery.current !== nextQuery) setPage(null)
    currentQuery.current = nextQuery
    if (!q) {
      setBusy(false)
      return
    }
    let live = true
    let timer = 0
    setBusy(true)
    const search = async () => {
      try {
        const result = await window.aiOffice.searchFiles({
          q,
          ext: filter === 'all' ? undefined : filter,
          limit: 100,
        })
        if (!live) return
        setPage(result)
        if (result.index.pending > 0 || result.index.scanning)
          timer = window.setTimeout(search, 1500)
      } catch (cause) {
        if (live) setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        if (live) setBusy(false)
      }
    }
    timer = window.setTimeout(search, 150)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [active, composing, q, filter, refresh])

  const rerankKey =
    q && page && page.hits.length >= 2
      ? JSON.stringify({ q, paths: page.hits.slice(0, 20).map((hit) => hit.path), filter })
      : ''
  useEffect(() => {
    if (!active || !rerankKey) return
    let live = true
    const timer = window.setTimeout(() => {
      const candidates = JSON.parse(rerankKey) as { q: string; paths: string[] }
      void window.aiOffice
        .rerankSearch({ q: candidates.q, paths: candidates.paths })
        .then((result) => {
          if (live) setRerank(result ? { key: rerankKey, result } : null)
        })
        .catch(() => {
          if (live) setRerank(null)
        })
    }, 600)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [active, rerankKey, refresh])

  const hits = useMemo(() => {
    const local = page?.hits ?? []
    if (!rerank || rerank.key !== rerankKey) return local
    const order = new Map(rerank.result.order.map((path, index) => [path, index]))
    return [...local].sort(
      (a, b) => (order.get(a.path) ?? Infinity) - (order.get(b.path) ?? Infinity),
    )
  }, [page, rerank, rerankKey])

  return (
    <section className="ex-workspace-search" hidden={!active} aria-label={t('workspaceSearch')}>
      <div className="ex-content-heading">
        <span className="ex-heading-icon">
          <Icon name="search" size={28} />
        </span>
        <div className="ex-location-title">
          <h1>{t('workspaceSearch')}</h1>
        </div>
        <button type="button" className="ex-tool with-label ex-search-back" onClick={onClose}>
          <Icon name={lang === 'ar' ? 'right' : 'left'} size={16} />
          <span>{backLabel}</span>
        </button>
      </div>
      <div className="ex-workspace-search-content">
        <div className="file-search-group">
          <div className={`file-search${q ? ' active' : ''}`}>
            <Icon name="search" size={16} />
            <input
              ref={input}
              type="search"
              aria-label={homeText('searchFilesPlaceholder')}
              placeholder={homeText('searchFilesPlaceholder')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={(event) => {
                setComposing(false)
                setQuery(event.currentTarget.value)
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
                event.preventDefault()
                event.stopPropagation()
                if (query) setQuery('')
                else onClose()
              }}
            />
            {query && (
              <button
                type="button"
                className="file-search-clear"
                aria-label={homeText('searchClear')}
                onClick={() => {
                  setQuery('')
                  input.current?.focus()
                }}
              >
                <Icon name="close" size={12} />
              </button>
            )}
          </div>
          <button
            type="button"
            className="file-search-settings"
            title={homeText('searchJevSettings')}
            aria-label={homeText('searchJevSettings')}
            onClick={() => onOpenSettings(SEARCH_SETTINGS)}
          >
            <Icon name="sort" size={17} />
          </button>
        </div>
        <div className="filter-pills" role="tablist" aria-label={homeText('filterAria')}>
          {FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={filter === item.key}
              className={`filter-pill${filter === item.key ? ' active' : ''}`}
              onClick={() => setFilter(item.key)}
            >
              {homeText(item.label)}
            </button>
          ))}
        </div>
        {!q ? (
          <p className="ex-search-hint">{homeText('searchFilesPlaceholder')}</p>
        ) : (
          <div className="search-results" aria-live="polite" aria-busy={busy}>
            <div className="search-heading">
              {rerank?.key === rerankKey && (
                <span className="search-rerank-badge" title={homeText('searchRerankedBy')}>
                  Jev
                </span>
              )}
              <span className="search-count">
                {homeText(page?.total === 1 ? 'searchResultCountOne' : 'searchResultCount', {
                  n: page?.total ?? 0,
                })}
              </span>
            </div>
            {(busy || page?.index.pending || page?.index.scanning) && (
              <p className="search-status" role="status">
                {page ? homeText('searchIndexing', { n: page.index.pending }) : t('loading')}
              </p>
            )}
            {error ? (
              <div role="alert">
                <p>{error}</p>
                <button
                  type="button"
                  className="ex-secondary"
                  onClick={() => setRefresh((value) => value + 1)}
                >
                  {t('retry')}
                </button>
              </div>
            ) : page && !hits.length && !page.index.pending && !page.index.scanning ? (
              <p className="empty-hint">{homeText('searchNoResults', { q })}</p>
            ) : (
              <ul className="search-list">
                {hits.map((hit) => (
                  <li key={hit.path} className="ex-search-hit-row">
                    <button
                      type="button"
                      className="search-row"
                      onClick={() => onOpenFile(hit.path)}
                    >
                      <span className="ex-search-file-type" aria-hidden="true">
                        {hit.ext.toUpperCase()}
                      </span>
                      <span className="search-main">
                        <span className="search-name" dir="auto">
                          {markText(hit.name, hit.needles).map((part, index) =>
                            part.hit ? (
                              <mark className="search-hit" key={index}>
                                {part.text}
                              </mark>
                            ) : (
                              <span key={index}>{part.text}</span>
                            ),
                          )}
                        </span>
                        <span className="search-path" title={hit.path} dir="auto">
                          {markText(hit.path, hit.needles).map((part, index) =>
                            part.hit ? (
                              <mark className="search-hit" key={index}>
                                {part.text}
                              </mark>
                            ) : (
                              <span key={index}>{part.text}</span>
                            ),
                          )}
                        </span>
                        {hit.snippet && (
                          <span className="search-snippet">
                            {hit.snippet.map((part, index) =>
                              part.hit ? (
                                <mark className="search-hit" key={index}>
                                  {part.text}
                                </mark>
                              ) : (
                                <span key={index}>{part.text}</span>
                              ),
                            )}
                          </span>
                        )}
                      </span>
                    </button>
                    {canSelectForChat(hit.path) && (
                      <button
                        type="button"
                        className="ex-tool ex-search-chat"
                        title={t('useInWorkspace')}
                        aria-label={t('useInWorkspace') + ' · ' + hit.name}
                        onClick={() => onSelectForChat(hit.path)}
                      >
                        <Icon name="sparkles" size={17} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
