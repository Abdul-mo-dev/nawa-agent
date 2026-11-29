import { useCallback, useEffect, useRef, useState } from 'react'
import { SOURCE_LABELS, SourceStatusDetails, SourceStatusMenu, sourceStateLabel } from '@nawa/ui'
import type { SourceView } from '../../shared/source-api'
import type { DirectoryEvidence } from '../../shared/directory-evidence'
import { useI18n } from './locale'

/** Displays the same catalog/preparation facts supplied to request preparation. */
export function SourceStatusBar({
  paths,
  disabled = false,
}: {
  paths: readonly string[]
  disabled?: boolean
}) {
  const { lang } = useI18n(),
    labels = SOURCE_LABELS[lang]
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
          setValues(values)
          setError('')
        }
      } catch (cause) {
        if (epoch.current === id) setError(String(cause))
      } finally {
        if (epoch.current === id) setBusy(false)
      }
    },
    [key],
  )
  useEffect(() => {
    setValues([])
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
  const summary = `${labels.sources}: ${JSON.parse(key).length}${changed ? ` · ${changed} ${labels.changed}` : ''}${unavailable ? ` · ${unavailable} ${labels.unavailable}` : ''}`
  return (
    <SourceStatusMenu lang={lang} summary={summary}>
      <button type="button" disabled={busy} onClick={() => void refresh(true)}>
        {busy ? '…' : labels.recheck}
      </button>
      {error && <p role="alert">{error}</p>}
      {!values.length && <p>{labels.unchecked}</p>}
      {values.map((value) => (
        <div className="chat-source-status-file" key={value.path}>
          <strong dir="auto">{value.path.split(/[\\/]/).at(-1)}</strong>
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
              {value.search?.partial ? ' · partial' : ''}
            </dd>
            <dt>{labels.analysis}</dt>
            <dd>{sourceStateLabel(value.analysis?.state, lang)}</dd>
            {value.background && (
              <>
                <dt>{labels.updates}</dt>
                <dd>
                  {labels.search}: {sourceStateLabel(value.background.search.state, lang)} ·{' '}
                  {labels.analysis}: {sourceStateLabel(value.background.analysis.state, lang)}
                </dd>
              </>
            )}
            {value.source && (
              <>
                <dt>{labels.checked}</dt>
                <dd>{new Date(value.source.checkedAt).toLocaleString()}</dd>
              </>
            )}
          </dl>
          {value.search?.error && <p>{value.search.error}</p>}
          {value.analysis?.message && <p>{value.analysis.message}</p>}
          {value.inventory && (
            <p>
              {value.inventory.files}
              {value.inventory.complete ? '' : '+'} files · Recorded search indexes:{' '}
              {value.inventory.indexed} · Analysis ready: {value.inventory.analysisReady} · Needs
              review: {value.inventory.needsReview} · Changed: {value.inventory.changed}.{' '}
              {value.inventory.complete
                ? 'Enumeration complete.'
                : 'Enumeration incomplete; counts cover only visited files.'}{' '}
              Source versions are checked before use.
            </p>
          )}
          {value.background?.limitReached && (
            <p>Automatic update enrollment limit reached. Refresh this file explicitly.</p>
          )}
          {value.background &&
            [value.background.search, value.background.analysis]
              .filter((state) => state.retryAt)
              .map((state, index) => (
                <p key={index}>Retry: {new Date(state.retryAt!).toLocaleString()}</p>
              ))}
          {value.errors.map((error, index) => (
            <p key={index}>{error}</p>
          ))}
          {value.access === 'attached' &&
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
                  {lang === 'ar'
                    ? 'تحديث البحث والجداول'
                    : lang === 'ja'
                      ? '検索と表を更新'
                      : 'Refresh search and tables'}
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
                    {lang === 'ar'
                      ? 'مراجعة بيانات الجداول'
                      : lang === 'ja'
                        ? '表データを確認'
                        : 'Review table data'}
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
                  .catch((error) => setError(String(error)))
              }}
            >
              {labels.locate}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void window.nawaSources
                .receipts(value.path)
                .then((results) =>
                  setReceipts((previous) => ({ ...previous, [value.path]: results })),
                )
                .catch((error) => setError(String(error)))
            }}
          >
            View saved analysis
          </button>
          {receipts[value.path]?.length === 0 && <p>No saved analytical receipts.</p>}
          {receipts[value.path]?.map((receipt) => (
            <details key={receipt.id}>
              <summary>
                {new Date(receipt.createdAt).toLocaleString()} · {receipt.operation} ·{' '}
                {labels.historical}
              </summary>
              <p>Historical result. Source bytes and original tables may no longer be retained.</p>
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
          {!!receipts[value.path]?.length &&
            (forgetPath === value.path ? (
              <div>
                <p>
                  Delete saved analytical receipts for this source? Conversation text, prepared
                  tables and exported SQLite files are retained.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    void window.nawaSources
                      .forgetReceipts(value.path, true)
                      .then(() => {
                        setReceipts((previous) => ({ ...previous, [value.path]: [] }))
                        setForgetPath(null)
                      })
                      .catch((error) => setError(String(error)))
                  }}
                >
                  Confirm deletion
                </button>{' '}
                <button type="button" onClick={() => setForgetPath(null)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setForgetPath(value.path)}>
                Delete saved analytical receipts
              </button>
            ))}
        </div>
      ))}
    </SourceStatusMenu>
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
