import { useEffect, useState } from 'react'
import { useI18n } from '../locale'
import { Dialog } from './Controls'
import { explorerText } from './strings'

function useStarredGroups(revision: number) {
  const [groups, setGroups] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)
    void window.aiOffice
      .starredGroups()
      .then((groups) => {
        if (alive) setGroups(groups)
      })
      .catch((error: unknown) => {
        if (alive) setError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [revision, attempt])
  return { groups, loading, error, retry: () => setAttempt((n) => n + 1) }
}

export function StarredGroupFilter({
  revision,
  group,
  onChange,
}: {
  revision: number
  group: string | null
  onChange: (group: string | null) => void
}) {
  const { t, lang } = useI18n()
  const ex = explorerText(lang)
  const { groups, loading, error, retry } = useStarredGroups(revision)
  useEffect(() => {
    if (!loading && !error && group && !groups.includes(group)) onChange(null)
  }, [groups, loading, error, group, onChange])
  if (error)
    return (
      <div className="ex-notice is-error" role="alert">
        <span>{error}</span>
        <button type="button" onClick={retry}>
          {ex('retry')}
        </button>
      </div>
    )
  if (!groups.length && !group) return null
  return (
    <label className="ex-group-filter">
      {t('groupFilterAria')}
      <select
        value={group ?? ''}
        disabled={loading}
        onChange={(event) => onChange(event.target.value || null)}
      >
        <option value="">{t('filterAll')}</option>
        {groups.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}

export function StarredGroupPicker({
  paths,
  onClose,
  onSaved,
}: {
  paths: string[]
  onClose: () => void
  onSaved: () => void
}) {
  const { t, lang } = useI18n()
  const ex = explorerText(lang)
  const { groups, loading, error: loadError, retry } = useStarredGroups(0)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async (group: string | null) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await window.aiOffice.setStarredGroup(paths, group)
      onSaved()
      onClose()
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title={t('moveToGroupTitle')} onClose={() => !busy && onClose()}>
      <p>{t('selectedCount', { n: paths.length })}</p>
      {(loadError || error) && (
        <p className="ex-error" role="alert">
          {loadError || error}
          {loadError && (
            <button type="button" className="ex-secondary" onClick={retry}>
              {ex('retry')}
            </button>
          )}
        </p>
      )}
      {loading && <p role="status">{ex('loading')}</p>}
      <div className="ex-group-list">
        {groups.map((group) => (
          <button
            key={group}
            type="button"
            className="ex-secondary"
            dir="auto"
            disabled={busy || loading}
            onClick={() => void save(group)}
          >
            {group}
          </button>
        ))}
      </div>
      <form
        className="ex-group-new"
        onSubmit={(event) => {
          event.preventDefault()
          if (name.trim()) void save(name.trim())
        }}
      >
        <label className="ex-name-field">
          {t('groupNamePlaceholder')}
          <input value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
        </label>
        <button type="submit" className="ex-primary" disabled={busy || !name.trim()}>
          {t('newGroup')}
        </button>
      </form>
      <div className="ex-dialog-actions">
        <button
          type="button"
          className="ex-secondary"
          disabled={busy}
          onClick={() => void save(null)}
        >
          {t('removeFromGroup')}
        </button>
        <button type="button" className="ex-secondary" disabled={busy} onClick={onClose}>
          {t('cancel')}
        </button>
      </div>
    </Dialog>
  )
}
