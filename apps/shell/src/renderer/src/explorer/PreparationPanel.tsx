import { useState, useRef, useEffect } from 'react'
import { fileCapabilities } from '../../../shared/file-capabilities'
import { MAX_SELECTED_RESOURCES } from '../../../shared/resource-selection'
import { useAnalyticsStatuses, AnalyticsBadge } from '../analytics/AnalyticsStatus'
import { AnalyticsToolbar } from '../analytics/AnalyticsToolbar'
import { useI18n } from '../locale'
import { RagBadge, useRagStatuses } from '../rag/RagStatus'
import type { PreparationBatch } from './IndexSelectedButton'
import { basename, type Item } from './model'
import { PanelDialog } from './PanelDialog'
import { indexedFile, readiness } from './readiness'
import { useSidebarText } from './sidebar-i18n'
import { explorerText } from './strings'

export type PreparationView = 'batch' | 'status' | 'scope'

interface Props {
  view: PreparationView
  folder: string
  files: Item[]
  batch?: PreparationBatch
  busy: boolean
  close(): void
  attach(files: Item[], agent: boolean): void
  setup(): void
}

export function PreparationPanel({
  view,
  folder,
  files,
  batch,
  busy,
  close,
  attach,
  setup,
}: Props) {
  const { lang } = useI18n()
  const { s } = useSidebarText()
  const t = explorerText(lang)
  const [review, setReview] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const [disabled, setDisabled] = useState(false)
  const [filter, setFilter] = useState('')
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const matching = filter
    ? files.filter((file) => file.name.toLocaleLowerCase().includes(filter.toLocaleLowerCase()))
    : files
  const tooMany = matching.length > MAX_SELECTED_RESOURCES
  const targets = tooMany ? [] : matching
  const search = useRagStatuses(targets)
  const tables = useAnalyticsStatuses(targets)
  const scope = view === 'scope'
  const entries = targets.map((file) => ({
    file,
    support: fileCapabilities(file.path),
    ...readiness(
      file.path,
      search.statuses[file.path],
      tables.statuses[file.path],
      search.progress,
      tables.progress,
    ),
  }))
  const searchable = entries.filter((row) => row.support.search)
  const analytical = entries.filter((row) => row.support.analysis)
  const indexed = searchable.filter((row) => row.indexed)
  const approved = analytical.filter((row) => row.approved)
  const pending = entries.filter((row) => row.needsReview)
  const failed = entries.filter((row) => row.failed)
  const loading = targets.some((file) => !search.statuses[file.path]) && !search.error
  const canAttach = !busy && !checking && !loading && !search.error && indexed.length > 0
  const confirm = async (agent: boolean) => {
    if (!canAttach) return
    setChecking(true)
    setError('')
    try {
      const { settings } = await window.nawaRag.settings()
      if (!mounted.current) return
      if (!settings.enabled) {
        setDisabled(true)
        return
      }
      const selected = indexed.map((row) => row.file)
      // Only attach the reviewed snapshot. Recheck hashes and profile immediately before use.
      const verified = new Map(
        (
          await window.nawaRag.statuses(
            selected.map((file) => file.path),
            true,
          )
        ).map((status) => [status.path, status]),
      )
      if (!mounted.current) return
      if (
        selected.some((file) => {
          const value = verified.get(file.path)
          return !indexedFile(value) || value?.sourceHash !== search.statuses[file.path]?.sourceHash
        })
      ) {
        setError(t('scopeChanged'))
        return
      }
      attach(selected, agent)
    } catch (cause) {
      setError(String(cause))
    } finally {
      setChecking(false)
    }
  }
  const heading = scope ? t('useIndexed') : t('prepStatus')
  return (
    <PanelDialog
      open
      title={review ? s('Review table data') : heading}
      className="ex-prep-panel"
      closeDisabled={checking}
      onClose={review ? () => setReview(false) : close}
      footer={
        review ? (
          <button className="set-btn" onClick={() => setReview(false)}>
            {t('back')}
          </button>
        ) : (
          <>
            {!scope && pending.length > 0 && (
              <button className="set-btn primary" disabled={busy} onClick={() => setReview(true)}>
                {s('Review table data')}
              </button>
            )}
            {(disabled || !scope) && (
              <button className="set-btn" onClick={setup}>
                {s('Knowledge settings')}
              </button>
            )}
            {scope && !disabled && (
              <>
                {window.nawaGeneralAgent && (
                  <button
                    className="set-btn"
                    disabled={!canAttach}
                    onClick={() => void confirm(true)}
                  >
                    {t('agentChat')}
                  </button>
                )}
                <button
                  className="set-btn primary"
                  disabled={!canAttach}
                  onClick={() => void confirm(false)}
                >
                  {checking ? t('checkingIndex') : t('attachIndex') + ' · ' + indexed.length}
                </button>
              </>
            )}
          </>
        )
      }
    >
      {review ? (
        <AnalyticsToolbar folder={folder} inSidebar />
      ) : (
        <>
          <strong>
            {view === 'batch' ? t('batchScope') : t('progressScope')} · <bdi>{folder}</bdi>
          </strong>
          <p>{scope ? t('indexedNotice') : t('readinessHelp')}</p>
          {files.length > MAX_SELECTED_RESOURCES && (
            <input
              className="set-input"
              type="search"
              aria-label={t('searchFiles')}
              placeholder={t('searchFiles')}
              value={filter}
              disabled={checking}
              onChange={(e) => setFilter(e.target.value)}
            />
          )}
          {tooMany ? (
            <p role="alert">
              {matching.length} {t('items')} · {t('narrowFiles')}
            </p>
          ) : (
            <>
              <div className="ex-prep-counts" role="status">
                <span>
                  {t('indexed')}{' '}
                  <b>
                    {indexed.length}/{searchable.length}
                  </b>
                </span>
                {!scope && (
                  <>
                    <span>
                      {t('approved')}{' '}
                      <b>
                        {approved.length}/{analytical.length}
                      </b>
                    </span>
                    <span>
                      {t('needsReview')} <b>{pending.length}</b>
                    </span>
                    <span>
                      {t('prepFailed')} <b>{failed.length}</b>
                    </span>
                  </>
                )}
              </div>
              {!scope && (
                <div className="ex-prep-bars">
                  {searchable.length > 0 && (
                    <label>
                      {t('indexing')}
                      <progress max={searchable.length} value={indexed.length} />
                    </label>
                  )}
                  {analytical.length > 0 && (
                    <label>
                      {t('dataAnalysis')}
                      <progress max={analytical.length} value={approved.length} />
                    </label>
                  )}
                </div>
              )}
              {busy && <p role="status">{t('preparing')}</p>}
              {loading && <p role="status">{t('checkingIndex')}</p>}
              {disabled && <p role="alert">{t('indexDisabled')}</p>}
              {error && <p role="alert">{error}</p>}
              {search.error && <p role="alert">{search.error}</p>}
              {search.progress?.folder === folder && search.progress.refreshWarning && (
                <p role="alert">{search.progress.refreshWarning}</p>
              )}
              {!scope && tables.error && <p role="alert">{tables.error}</p>}
              {batch?.errors.map((message) => (
                <p key={message} role="alert">
                  {message}
                </p>
              ))}
              {scope && !loading && !search.error && !indexed.length && <p>{t('indexEmpty')}</p>}
              {!scope && !entries.length && <p>{t('noResults')}</p>}
              {(scope ? indexed : entries).map(({ file, state }) => (
                <div className="ex-prep-entry" key={file.path}>
                  <strong dir="auto" title={file.path}>
                    {basename(file.path)}
                  </strong>
                  <span className="ex-ready" data-ready={state}>
                    {search.error || tables.error ? t('unavailable') : t(state)}
                  </span>
                  <div className="nawa-file-preparation-status">
                    <RagBadge
                      expanded
                      path={file.path}
                      value={search.statuses[file.path]}
                      error={search.error}
                      progress={search.progress}
                    />
                  </div>
                  {!scope && (
                    <div className="nawa-file-preparation-status">
                      <AnalyticsBadge
                        expanded
                        path={file.path}
                        value={tables.statuses[file.path]}
                        error={tables.error}
                        progress={tables.progress}
                      />
                    </div>
                  )}
                </div>
              ))}
            </>
          )}
        </>
      )}
    </PanelDialog>
  )
}
