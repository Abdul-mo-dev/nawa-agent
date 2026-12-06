import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import type {
  ChatArtifactReceipt,
  ChatArtifactResult,
  ChatArtifactScope,
} from '../../../../shared/chat-artifacts'
import { useI18n } from '../../locale'
import { agentResultsLabels } from '../../i18n/strings-agent-results'
import { FileArtifact } from '../rich/RichResponse'
import { RecordedResultsContext, resultReferenceKey } from './recorded-results-context'
import './artifact-results.css'

interface ResultsState {
  scope?: ChatArtifactScope
  count: number
  results?: ChatArtifactResult[]
  loading: boolean
  failed: boolean
  checking: string | null
  checkError: string | null
  anchorRef: RefObject<HTMLElement | null>
  setExpanded(value: boolean): void
  refresh(): void
  check(id: string): void
}

const ResultsContext = createContext<ResultsState | undefined>(undefined)
export const useArtifactResults = () => useContext(ResultsContext)

function deduplicate<T extends ChatArtifactReceipt>(items: readonly T[], cwd?: string): T[] {
  const results = new Map<string, T>()
  for (const item of items) results.set(resultReferenceKey(item.reference, cwd), item)
  return [...results.values()]
}

/** One inventory per turn is shared by task details and response links. */
export function ArtifactResultsProvider({
  chatId,
  turnId,
  cwd,
  receipts,
  revision,
  terminal,
  active = true,
  children,
}: {
  chatId?: string
  turnId?: string
  cwd?: string
  receipts: readonly ChatArtifactReceipt[]
  revision: string
  terminal: boolean
  active?: boolean
  children: ReactNode
}) {
  const scope = useMemo<ChatArtifactScope | undefined>(
    () => (chatId && turnId ? { mode: 'agent', chatId, messageId: turnId } : undefined),
    [chatId, turnId],
  )
  const scopeKey = JSON.stringify(scope)
  const api = window.nawaChatArtifacts
  const recorded = useMemo(() => deduplicate(receipts, cwd), [receipts, cwd])
  const anchorRef = useRef<HTMLElement>(null)
  const [visible, setVisible] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [results, setResults] = useState<ChatArtifactResult[]>()
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [checking, setChecking] = useState<string | null>(null)
  const [checkError, setCheckError] = useState<string | null>(null)
  const requests = useRef({
    key: scopeKey,
    running: false,
    pending: false,
    cancelled: false,
    mutation: 0,
    checkingId: null as string | null,
  })
  useEffect(() => {
    const state = {
      key: scopeKey,
      running: false,
      pending: false,
      cancelled: false,
      mutation: 0,
      checkingId: null as string | null,
    }
    requests.current = state
    setResults(undefined)
    setFailed(false)
    setChecking(null)
    setCheckError(null)
    return () => {
      state.cancelled = true
    }
  }, [scopeKey])
  useEffect(() => {
    const element = anchorRef.current
    if (!element || !recorded.length) return
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '100px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [recorded.length, scopeKey])

  const refresh = useCallback(async () => {
    const state = requests.current
    if (!scope || !api?.list || state.cancelled || state.key !== scopeKey) return
    if (state.running) {
      state.pending = true
      return
    }
    state.running = true
    setLoading(true)
    try {
      do {
        state.pending = false
        const mutation = state.mutation
        try {
          const next = await api.list(scope)
          if (!state.cancelled && requests.current === state && mutation === state.mutation) {
            setResults(deduplicate(next, cwd))
            setFailed(false)
          }
        } catch {
          if (!state.cancelled && requests.current === state && mutation === state.mutation)
            setFailed(true)
        }
      } while (state.pending && !state.cancelled && requests.current === state)
    } finally {
      state.running = false
      if (!state.cancelled && requests.current === state) setLoading(false)
    }
  }, [api, scope, scopeKey, cwd])

  useEffect(() => {
    if (active && recorded.length && (expanded || (terminal && visible))) void refresh()
  }, [active, recorded.length, expanded, terminal, visible, revision, refresh])
  useEffect(() => {
    if (!active || !expanded) return
    const focus = () => {
      void refresh()
    }
    window.addEventListener('focus', focus)
    return () => window.removeEventListener('focus', focus)
  }, [active, expanded, refresh])

  const check = useCallback(
    async (id: string) => {
      const state = requests.current
      if (!scope || !api?.check || state.checkingId || state.cancelled) return
      state.checkingId = id
      state.mutation++
      setChecking(id)
      setCheckError(null)
      try {
        const next = await api.check(scope, id)
        if (!state.cancelled && requests.current === state) {
          state.mutation++
          setFailed(false)
          setResults((current) =>
            deduplicate([...(current ?? []).filter((item) => item.id !== id), next], cwd),
          )
        }
      } catch {
        if (!state.cancelled && requests.current === state) setCheckError(id)
      } finally {
        state.checkingId = null
        if (!state.cancelled && requests.current === state) setChecking(null)
      }
    },
    [api, scope, cwd],
  )

  const references = useMemo(
    () => ({
      find: (candidateScope: ChatArtifactScope, reference: string) => {
        if (
          !scope ||
          candidateScope.mode !== scope.mode ||
          candidateScope.chatId !== scope.chatId ||
          candidateScope.messageId !== scope.messageId
        )
          return
        const key = resultReferenceKey(reference, cwd)
        const result = results?.find((item) => resultReferenceKey(item.reference, cwd) === key)
        if (result) return { reference: result.reference, available: result.canOpen }
        const receipt = recorded.find((item) => resultReferenceKey(item.reference, cwd) === key)
        if (receipt) return { reference: receipt.reference, available: true }
      },
    }),
    [scope, results, recorded, cwd],
  )
  const state = useMemo<ResultsState>(
    () => ({
      scope,
      count: Math.max(recorded.length, results?.length ?? 0),
      results,
      loading,
      failed,
      checking,
      checkError,
      anchorRef,
      setExpanded,
      refresh,
      check,
    }),
    [scope, recorded.length, results, loading, failed, checking, checkError, refresh, check],
  )
  return (
    <ResultsContext.Provider value={state}>
      <RecordedResultsContext.Provider value={references}>
        {children}
      </RecordedResultsContext.Provider>
    </ResultsContext.Provider>
  )
}

function ResultRow({ result, state }: { result: ChatArtifactResult; state: ResultsState }) {
  const { lang, dateLocale } = useI18n()
  const t = agentResultsLabels(lang)
  const [revealing, setRevealing] = useState(false)
  const [revealFailed, setRevealFailed] = useState(false)
  const revealRequest = useRef({ active: true, pending: false })
  const revealIdentity = JSON.stringify([result.id, result.reference, state.scope])
  useEffect(() => {
    const request = { active: true, pending: false }
    revealRequest.current = request
    setRevealing(false)
    setRevealFailed(false)
    return () => {
      request.active = false
    }
  }, [revealIdentity])
  const available = result.availability === 'available' || result.availability === 'changed'
  const reveal = async () => {
    const request = revealRequest.current
    if (!available || !state.scope || request.pending || !request.active) return
    request.pending = true
    setRevealing(true)
    setRevealFailed(false)
    try {
      await window.nawaChatArtifacts.reveal(state.scope, result.reference)
    } catch {
      if (request.active && revealRequest.current === request) setRevealFailed(true)
    } finally {
      request.pending = false
      if (request.active && revealRequest.current === request) setRevealing(false)
    }
  }
  const checked = result.checks.length > 0
  const current = !state.failed && !state.loading && result.availability === 'available'
  const matching = result.checks.filter(
    (check) => !!check.fingerprint && check.fingerprint === result.fingerprint,
  )
  const failed = result.checks.some(
    (check) =>
      check.status === 'failed' && (!check.fingerprint || check.fingerprint === result.fingerprint),
  )
  const summary = state.loading
    ? t.refreshingAvailability
    : state.failed
      ? t.availabilityUnknown
      : result.availability !== 'available'
        ? t[result.availability]
        : failed
          ? t.checksFailed
          : matching.length === result.checks.length &&
              checked &&
              matching.every((check) => check.status === 'passed')
            ? matching.length === 1 && matching[0].kind === 'readable'
              ? t.readable
              : t.checksPassed
            : matching.some((check) => check.status === 'passed')
              ? t.checksPending
              : t.notChecked
  return (
    <li
      className="agent-result-row"
      aria-label={result.name}
      data-result-id={result.id}
      data-availability={result.availability}
    >
      <FileArtifact
        key={`${result.id}:${result.fingerprint ?? ''}:${result.availability}`}
        name={result.name}
        reference={result.reference}
        scope={state.scope}
        filesReady={available}
        lang={lang}
        initiallyOpen={false}
        openable={result.canOpen}
      />
      <div className="agent-result-state">
        <span>{t[result.operation]}</span>
        <span>{summary}</span>
        <button
          type="button"
          className="ws-chat-close"
          aria-label={`${t.reveal} · ${result.name}`}
          aria-busy={revealing || undefined}
          disabled={!available || !state.scope || revealing}
          onClick={() => void reveal()}
        >
          {t.reveal}
        </button>
        <button
          type="button"
          className="ws-chat-close"
          aria-label={`${t.check} · ${result.name}`}
          disabled={!available || !!state.checking || state.loading}
          onClick={() => state.check(result.id)}
        >
          {state.checking === result.id ? t.checking : t.check}
        </button>
      </div>
      {revealFailed && <p role="status">{t.revealFailed}</p>}
      {state.checkError === result.id && <p role="status">{t.checkFailed}</p>}
      <details className="agent-result-checks">
        <summary>{t.checks}</summary>
        <p>{t.checkNote}</p>
        <dl>
          <div>
            <dt>{t.source}</dt>
            <dd>
              <bdi>{result.tool}</bdi>
            </dd>
          </div>
          <div>
            <dt>{t.recordedAt}</dt>
            <dd>
              <time dateTime={new Date(result.recordedAt).toISOString()}>
                {new Date(result.recordedAt).toLocaleString(dateLocale)}
              </time>
            </dd>
          </div>
        </dl>
        {!checked && <p>{t.notChecked}</p>}
        {checked && (
          <ul>
            {result.checks.map((check, index) => {
              const earlier =
                check.status !== 'not-checked' &&
                !!check.fingerprint &&
                (!current || check.fingerprint !== result.fingerprint)
              return (
                <li key={`${check.kind}:${index}`}>
                  <strong>{t[check.kind]}</strong> · {earlier && `${t.earlierCheck} · `}
                  {check.status === 'not-checked' ? t.notChecked : t[check.status]}
                  <div>
                    {check.status === 'not-checked' ? t.recordedAt : t.checkedAt} ·{' '}
                    <time dateTime={new Date(check.checkedAt).toISOString()}>
                      {new Date(check.checkedAt).toLocaleString(dateLocale)}
                    </time>
                  </div>
                  {!!check.details?.length && (
                    <ul>
                      {check.details.map((detail, detailIndex) => (
                        <li key={detailIndex} dir="auto">
                          {detail}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {result.fingerprint && (
          <p>
            {t.fingerprint} · <code>{result.fingerprint}</code>
          </p>
        )}
      </details>
    </li>
  )
}

export function ArtifactResults() {
  const state = useArtifactResults()
  const { lang } = useI18n()
  const t = agentResultsLabels(lang)
  if (!state?.count) return null
  return (
    <section className="agent-results" aria-label={t.results} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="agent-results-heading">
        <strong>{t.count.replace('{count}', String(state.count))}</strong>
        <button
          type="button"
          className="ws-chat-close"
          disabled={!state.scope || state.loading || !!state.checking}
          onClick={state.refresh}
        >
          {t.refresh}
        </button>
      </div>
      {state.loading && <p role="status">{t.loading}</p>}
      {state.failed && <p role="status">{t.loadFailed}</p>}
      {!state.scope ? (
        <p>{t.loadEarlier}</p>
      ) : state.results?.length ? (
        <ul className="agent-result-list">
          {state.results.map((result) => (
            <ResultRow key={result.id} result={result} state={state} />
          ))}
        </ul>
      ) : (
        !state.loading && !state.failed && <p>{t.empty}</p>
      )}
    </section>
  )
}
