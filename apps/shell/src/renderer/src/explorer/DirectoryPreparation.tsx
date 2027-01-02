import { useEffect, useState } from 'react'
import type { RagPreview } from '../../../shared/rag-api'
import { fileCapabilities } from '../../../shared/file-capabilities'
import { useI18n } from '../locale'
import { Icon } from './Icons'
import type { PreparationMode } from './IndexSelectedButton'
import { basename, isWithin, type Item } from './model'
import { PanelDialog } from './PanelDialog'
import { useSidebarText } from './sidebar-i18n'
import { explorerText } from './strings'

type Mode = Exclude<PreparationMode, 'all'>

interface Props {
  folder: string
  mounted: boolean
  busy: boolean
  items: readonly Item[]
  selected: boolean
  onPrepare(paths: string[], mode: Mode): void
}

export function DirectoryPreparation({ folder, mounted, busy, items, selected, onPrepare }: Props) {
  const { lang, dateLocale } = useI18n()
  const t = explorerText(lang)
  const { s } = useSidebarText()
  const [review, setReview] = useState<{ mode: Mode; paths: string[] }>()
  const [preview, setPreview] = useState<string[]>()
  // Never substitute the whole directory for a selection that cannot be processed.
  const outside = selected && items.some((item) => !isWithin(item.path, folder))
  const paths: Record<Mode, string[]> = { embedding: [], analysis: [] }
  if (mounted && !outside) {
    for (const item of items) {
      if (item.kind !== 'file' || item.missing) continue
      const support = fileCapabilities(item.path)
      if (support.search) paths.embedding.push(item.path)
      if (support.analysis) paths.analysis.push(item.path)
    }
  }
  const label = (mode: Mode) => t(mode === 'embedding' ? 'indexing' : 'dataAnalysis')
  const button = (mode: Mode) => {
    const files = paths[mode]
    const reason = !mounted
      ? t('addForWorkspace')
      : outside
        ? s('Select files inside the opened directory.')
        : files.length > 256
          ? s('Select at most 256 files.')
          : !files.length
            ? t(mode === 'embedding' ? 'noSearchableFiles' : 'noTables')
            : null
    const help = t(mode === 'embedding' ? 'embedFiles' : 'analyzeTables')
    return (
      <button
        type="button"
        className="ex-command ex-prepare"
        aria-label={label(mode)}
        title={reason ?? help + ' · ' + files.length.toLocaleString(dateLocale)}
        aria-haspopup={selected ? undefined : 'dialog'}
        disabled={busy || !!reason}
        onClick={() => {
          if (selected) onPrepare(files, mode)
          else setReview({ mode, paths: files })
        }}
      >
        <Icon name={mode === 'embedding' ? 'index' : 'table'} />
        <span className="ex-command-label">{label(mode)}</span>
      </button>
    )
  }
  return (
    <>
      {button('embedding')}
      {selected && paths.embedding.length > 0 && (
        <button
          type="button"
          className="ex-command ex-preview"
          aria-haspopup="dialog"
          title={t('previewExtraction')}
          aria-label={t('previewExtraction')}
          disabled={busy}
          onClick={() => setPreview(paths.embedding)}
        >
          <Icon name="search" />
        </button>
      )}
      {button('analysis')}
      {review && (
        <PanelDialog
          open
          className="ex-prepare-dialog"
          title={label(review.mode)}
          onClose={() => setReview(undefined)}
          footer={
            <>
              <button type="button" className="set-btn" onClick={() => setReview(undefined)}>
                {t('cancel')}
              </button>
              <button
                type="button"
                className="set-btn primary"
                disabled={busy || !mounted}
                onClick={() => {
                  onPrepare(review.paths, review.mode)
                  setReview(undefined)
                }}
              >
                {t(review.mode === 'embedding' ? 'startIndexing' : 'startAnalysis')}
              </button>
            </>
          }
        >
          <strong>
            <bdi>{folder}</bdi> · {review.paths.length.toLocaleString(dateLocale)}
          </strong>
          <p>{t(review.mode === 'embedding' ? 'embeddingNotice' : 'analysisNotice')}</p>
          {review.mode === 'embedding' && (
            <button
              type="button"
              className="set-btn"
              disabled={busy || !mounted}
              onClick={() => setPreview(review.paths)}
            >
              {t('previewExtraction')}
            </button>
          )}
          <ul>
            {review.paths.map((path) => (
              <li key={path} dir="auto">
                {basename(path)}
              </li>
            ))}
          </ul>
        </PanelDialog>
      )}
      {preview && mounted && (
        <ExtractionPreview folder={folder} paths={preview} close={() => setPreview(undefined)} />
      )}
    </>
  )
}

function ExtractionPreview({
  folder,
  paths,
  close,
}: {
  folder: string
  paths: string[]
  close: () => void
}) {
  const { lang } = useI18n()
  const t = explorerText(lang)
  const [path, setPath] = useState(paths[0]!)
  const [result, setResult] = useState<RagPreview>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setError('')
    setResult(undefined)
    void window.nawaRag.preview(folder, path).then(
      (data) => {
        if (active) setResult(data)
      },
      (e) => {
        if (active) setError(e instanceof Error ? e.message : String(e))
      },
    )
    return () => {
      active = false
    }
  }, [folder, path])
  return (
    <PanelDialog
      open
      title={t('previewExtraction')}
      className="ex-prepare-dialog ex-extraction"
      onClose={close}
    >
      {paths.length === 1 ? (
        <strong dir="auto">{basename(path)}</strong>
      ) : (
        <select
          aria-label={t('selectedSources')}
          value={path}
          disabled={!result && !error}
          onChange={(event) => setPath(event.target.value)}
        >
          {paths.map((file) => (
            <option key={file} value={file}>
              {file.slice(folder.length).replace(/^[\\/]/, '')}
            </option>
          ))}
        </select>
      )}
      <p>{t('previewHint')}</p>
      {error ? (
        <p role="alert">{error}</p>
      ) : !result ? (
        <p role="status">{t('previewWorking')}</p>
      ) : (
        <>
          {result.truncated && <strong>{t('previewLimited')}</strong>}
          {result.warnings.map((warning, i) => (
            <p key={i} dir="auto">
              {warning}
            </p>
          ))}
          {result.chunks.map((text, i) => (
            <section key={i}>
              <strong>
                {t('previewChunk')} {i + 1}
              </strong>
              <pre dir="auto">{text}</pre>
            </section>
          ))}
        </>
      )}
    </PanelDialog>
  )
}
