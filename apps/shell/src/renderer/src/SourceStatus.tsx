import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { chatError } from '@nawa/ui/chat-feedback'
import {
  logChatFailure,
  SOURCE_LABELS,
  SourceStatusDetails,
  SourceStatusMenu,
  sourceStateLabel,
} from '@nawa/ui'
import type { SourceView } from '../../shared/source-api'
import type { DirectoryEvidence } from '../../shared/directory-evidence'
import { useI18n } from './locale'
import { chatUxLabels } from './i18n/strings-chat-ux'
import { requestSourceManagement } from './source-management-events'
import './source-management.css'

type SourceMenuRenderer = (menu: {
  summary: string
  count: number
  content(close: () => void): ReactNode
}) => ReactNode

/** Displays the same catalog/preparation facts supplied to request preparation. */
function SourceStatusContent({
  paths,
  disabled = false,
  management = false,
  renderMenu,
}: {
  paths: readonly string[]
  disabled?: boolean
  management?: boolean
  renderMenu?: SourceMenuRenderer
}) {
  const { lang, dateLocale } = useI18n(),
    labels = SOURCE_LABELS[lang]
  const ux = chatUxLabels(lang)
  const key = JSON.stringify([...new Set(paths)].slice(0, 256))
  const [values, setValues] = useState<SourceView[]>([])
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const [receipts, setReceipts] = useState<
    Record<string, import('../../shared/analytics-api').AnalyticsResult[]>
  >({})
  const [forgetPath, setForgetPath] = useState<string | null>(null)
  const epoch = useRef(0)
  const refresh = useCallback(
    async (verify = false) => {
      const id = ++epoch.current
      setBusy(true)
      try {
        const values = window.nawaSources
          ? await window.nawaSources.statuses(JSON.parse(key), verify)
          : []
        if (epoch.current === id) {
          for (const value of values) {
            const issue = value.search?.error || value.errors[0]
            if (issue) logChatFailure('workspace', issue)
          }
          setValues(values)
          setError('')
        }
      } catch (cause) {
        if (epoch.current === id) {
          logChatFailure('workspace', cause)
          setError(chatError(lang, cause))
        }
      } finally {
        if (epoch.current === id) setBusy(false)
      }
    },
    [key, lang],
  )
  useEffect(() => {
    setValues([])
    setReceipts({})
    setForgetPath(null)
    void refresh()
    let timer: ReturnType<typeof setTimeout> | undefined
    const off =
      window.aiOffice.onFolderChanged?.(() => {
        clearTimeout(timer)
        timer = setTimeout(() => void refresh(), 1000)
      }) ?? (() => {})
    const offSearch =
      window.nawaRag?.onChanged?.(() => {
        clearTimeout(timer)
        timer = setTimeout(() => void refresh(), 1000)
      }) ?? (() => {})
    const offAnalysis =
      window.nawaAnalytics?.onChanged?.(() => {
        clearTimeout(timer)
        timer = setTimeout(() => void refresh(), 1000)
      }) ?? (() => {})
    const focus = () => void refresh()
    const invalidate = () => {
      epoch.current++
    }
    window.addEventListener('focus', focus)
    return () => {
      invalidate()
      clearTimeout(timer)
      off()
      offSearch()
      offAnalysis()
      window.removeEventListener('focus', focus)
    }
  }, [refresh])
  const changed = values.filter(
    (value) => value.search?.status === 'stale' || value.analysis?.state === 'changed',
  ).length
  const unavailable = values.filter(
    (value) => value.access === 'detached' || value.source?.availability !== 'available',
  ).length
  const count = JSON.parse(key).length
  const summary = `${labels.sources}: ${count}${changed ? ` · ${changed} ${labels.changed}` : ''}${unavailable ? ` · ${unavailable} ${labels.unavailable}` : ''}`
  const content = (
    <>
      <button type="button" disabled={busy} onClick={() => void refresh(true)}>
        {busy ? '…' : labels.recheck}
      </button>
      {error && <p role="alert">{error}</p>}
      {!values.length && <p>{paths.length ? labels.unchecked : ux.noSources}</p>}
      {values.map((value) => (
        <div className="chat-source-status-file" key={value.path}>
          <strong dir="auto" title={value.path}>
            {value.path.split(/[\\/]/).at(-1)}
          </strong>
          <dl>
            <dt>{labels.saved}</dt>
            <dd>
              {value.access === 'detached'
                ? labels.unavailable
                : value.source?.availability === 'available'
                  ? value.source.verificationBasis === 'hash'
                    ? labels.current
                    : labels.unchecked
                  : labels.unavailable}
            </dd>
            <dt>{labels.search}</dt>
            <dd>
              {sourceStateLabel(value.search?.status, lang)}
              {value.search?.partial ? ` · ${ux.partial}` : ''}
            </dd>
            <dt>{labels.analysis}</dt>
            <dd>{sourceStateLabel(value.analysis?.state, lang)}</dd>
            {management && value.background && (
              <>
                <dt>{labels.updates}</dt>
                <dd>
                  {labels.search}: {sourceStateLabel(value.background.search.state, lang)} ·{' '}
                  {labels.analysis}: {sourceStateLabel(value.background.analysis.state, lang)}
                </dd>
              </>
            )}
            {management && value.source && (
              <>
                <dt>{labels.checked}</dt>
                <dd>{new Date(value.source.checkedAt).toLocaleString(dateLocale)}</dd>
              </>
            )}
          </dl>
          {!!(value.search?.error || value.errors.length) && (
            <p role="status">{chatError(lang, value.search?.error || value.errors[0])}</p>
          )}

          {management && value.inventory && (
            <p>
              {ux.sourceInventory
                .replace(
                  '{files}',
                  `${value.inventory.files}${value.inventory.complete ? '' : '+'}`,
                )
                .replace('{indexed}', String(value.inventory.indexed))
                .replace('{ready}', String(value.inventory.analysisReady))
                .replace('{review}', String(value.inventory.needsReview))
                .replace('{changed}', String(value.inventory.changed))}{' '}
              {!value.inventory.complete && ux.incompleteInventory}
            </p>
          )}
          {value.background?.limitReached && <p>{ux.enrollmentLimit}</p>}
          {management &&
            value.background &&
            [value.background.search, value.background.analysis]
              .filter((state) => state.retryAt)
              .map((state, index) => (
                <p key={index}>
                  {ux.nextRetry.replace(
                    '{time}',
                    new Date(state.retryAt!).toLocaleString(dateLocale),
                  )}
                </p>
              ))}
          {(management ||
            value.search?.error ||
            value.errors.length > 0 ||
            value.analysis?.state === 'failed') &&
            value.access === 'attached' &&
            value.source?.kind === 'file' &&
            value.source.availability === 'available' && (
              <>
                <button
                  type="button"
                  disabled={busy || disabled}
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent('nawa:prepare-source', {
                        detail: { path: value.path, mode: 'all' },
                      }),
                    )
                  }
                >
                  {ux.refreshSource}
                </button>
                {value.analysis?.state === 'needs-review' && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      window.dispatchEvent(
                        new CustomEvent('nawa:review-source', { detail: { path: value.path } }),
                      )
                    }
                  >
                    {ux.reviewTables}
                  </button>
                )}
              </>
            )}
          {(value.access === 'detached' || value.source?.availability !== 'available') && (
            <button
              type="button"
              onClick={() => {
                void window.nawaSources
                  .locate(value.path)
                  .then((result) => {
                    if (!result) return
                    try {
                      const active = localStorage.getItem(`nawa.history-active:${value.path}`)
                      if (active) localStorage.setItem(`nawa.history-active:${result.path}`, active)
                    } catch {
                      /* Optional history preference. */
                    }
                    window.dispatchEvent(new CustomEvent('nawa:source-located', { detail: result }))
                  })
                  .catch((error) => setError(chatError(lang, error)))
              }}
            >
              {labels.locate}
            </button>
          )}
          {management && (
            <button
              type="button"
              onClick={() => {
                void window.nawaSources
                  .receipts(value.path)
                  .then((results) =>
                    setReceipts((previous) => ({ ...previous, [value.path]: results })),
                  )
                  .catch((error) => setError(chatError(lang, error)))
              }}
            >
              {ux.savedAnalysis}
            </button>
          )}
          {management && receipts[value.path]?.length === 0 && <p>{ux.noSavedAnalysis}</p>}
          {management &&
            receipts[value.path]?.map((receipt) => (
              <details key={receipt.id}>
                <summary>
                  {new Date(receipt.createdAt).toLocaleString(dateLocale)} · {receipt.operation} ·{' '}
                  {labels.historical}
                </summary>
                <p>{ux.historicalResult}</p>
                <pre>
                  {JSON.stringify(
                    {
                      sources: receipt.sources,
                      summary: receipt.summary,
                      rows: receipt.rows,
                      warnings: receipt.warnings,
                    },
                    null,
                    2,
                  )}
                </pre>
              </details>
            ))}
          {management &&
            !!receipts[value.path]?.length &&
            (forgetPath === value.path ? (
              <div>
                <p>{ux.deleteReceiptsQuestion}</p>
                <button
                  type="button"
                  onClick={() => {
                    void window.nawaSources
                      .forgetReceipts(value.path, true)
                      .then(() => {
                        setReceipts((previous) => ({ ...previous, [value.path]: [] }))
                        setForgetPath(null)
                      })
                      .catch((error) => setError(chatError(lang, error)))
                  }}
                >
                  {ux.delete}
                </button>{' '}
                <button type="button" onClick={() => setForgetPath(null)}>
                  {ux.cancel}
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setForgetPath(value.path)}>
                {ux.deleteReceipts}
              </button>
            ))}
        </div>
      ))}
    </>
  )
  if (management)
    return <div className="chat-source-status-body nawa-source-management">{content}</div>
  const menuContent = (close: () => void) => (
    <>
      {content}
      <button
        type="button"
        onClick={() => {
          close()
          requestSourceManagement(JSON.parse(key))
        }}
      >
        {ux.sourceManagement}
      </button>
    </>
  )
  if (renderMenu) return renderMenu({ summary, count, content: menuContent })
  return (
    <SourceStatusMenu lang={lang} summary={summary} compactSummary={String(count)}>
      {menuContent}
    </SourceStatusMenu>
  )
}

export function SourceStatusBar(props: {
  paths: readonly string[]
  disabled?: boolean
  renderMenu?: SourceMenuRenderer
}) {
  return <SourceStatusContent {...props} />
}

export function SourceManagementPanel({ paths }: { paths: readonly string[] }) {
  const { lang } = useI18n()
  return (
    <>
      <p className="workspace-scope-help">{chatUxLabels(lang).sourceManagerHint}</p>
      <SourceStatusContent paths={paths} management />
    </>
  )
}

export function AnswerSourceStatus({
  evidence,
  at,
}: {
  evidence: readonly DirectoryEvidence[]
  at: number
}) {
  const { lang } = useI18n(),
    labels = SOURCE_LABELS[lang]
  const [state, setState] = useState<string>(labels.unchecked),
    [busy, setBusy] = useState(false)
  const [checkedAt, setCheckedAt] = useState<number | null>(null)
  const epoch = useRef(0)
  const key = JSON.stringify(evidence)
  const check = useCallback(async () => {
    const id = ++epoch.current
    setBusy(true)
    try {
      const sources = JSON.parse(key) as DirectoryEvidence[]
      const values = await window.nawaSources.checkEvidence(sources)
      if (epoch.current !== id) return
      const complete =
        sources.length > 0 &&
        values.length === sources.length &&
        sources.every((source) => values.some((value) => value.path === source.path))
      setState(
        complete && values.every((value) => value.state === 'current')
          ? labels.current
          : values.some((value) => value.state === 'changed')
            ? labels.historical
            : labels.unavailable,
      )
      setCheckedAt(Date.now())
    } catch {
      if (epoch.current === id) setState(labels.unavailable)
    } finally {
      if (epoch.current === id) setBusy(false)
    }
  }, [key, labels])
  useEffect(() => {
    const pendingChecks = epoch
    setState(labels.unchecked)
    setCheckedAt(null)
    void check()
    return () => {
      pendingChecks.current++
    }
  }, [check, labels.unchecked])
  useEffect(() => {
    const invalidate = () => {
      epoch.current++
      setBusy(false)
      setCheckedAt(null)
      setState(labels.unchecked)
    }
    const offFolder = window.aiOffice.onFolderChanged?.(invalidate)
    const offAnalysis = window.nawaAnalytics?.onChanged?.(invalidate)
    const offSearch = window.nawaRag?.onChanged?.(invalidate)
    return () => {
      offFolder?.()
      offAnalysis?.()
      offSearch?.()
    }
  }, [labels.unchecked])
  return (
    <SourceStatusDetails lang={lang} summary={`${labels.sources}: ${state}`}>
      <p>
        {labels.verified}: {new Date(at).toLocaleString()}
      </p>
      {checkedAt && (
        <p>
          {labels.checked}: {new Date(checkedAt).toLocaleString()}
        </p>
      )}
      <button type="button" disabled={busy} onClick={() => void check()}>
        {busy ? '…' : labels.recheck}
      </button>
      <ul>
        {evidence.map((source) => (
          <li key={source.path} dir="auto">
            {source.path}
          </li>
        ))}
      </ul>
    </SourceStatusDetails>
  )
}
