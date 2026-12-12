import type { AnalyticsFileStatus, AnalyticsProgress } from '../../../shared/analytics-api'
import { FileStatusIcon, type FileStatusState } from '../explorer/FileStatusIcon'
import { pathKey } from '../explorer/model'
import { useSidebarText } from '../explorer/sidebar-i18n'
import { useFileStatuses } from '../explorer/useFileStatuses'
import { fileStatusHelp } from '../explorer/file-status-help'
import { fileCapabilities } from '../../../shared/file-capabilities'

export function useAnalyticsStatuses(
  files: Array<{ path: string; mtimeMs: number; sizeBytes: number }>,
) {
  return useFileStatuses(files, window.nawaAnalytics, 'Analysis status is unavailable.')
}

export function AnalyticsBadge({
  value,
  error,
  progress,
  path = value?.path,
  expanded,
}: {
  value?: AnalyticsFileStatus
  error?: string
  progress?: AnalyticsProgress | null
  path?: string
  expanded?: boolean
}) {
  const { s } = useSidebarText()
  const current = progress?.running && path && pathKey(progress.current) === pathKey(path)
  const queued =
    progress?.running &&
    path &&
    progress.paths?.some((candidate) => pathKey(candidate) === pathKey(path))
  let state: FileStatusState = 'waiting'
  let label = 'Not prepared'
  const details: string[] = []
  if (error) {
    state = 'failed'
    label = 'Status unavailable'
    details.push(error)
  } else if (current || value?.state === 'importing') {
    state = 'busy'
    label = 'Preparing data…'
    if (current && progress?.message) details.push(progress.message)
    if (current && progress?.currentRows)
      details.push(s('{count} rows processed', { count: progress.currentRows.toLocaleString() }))
  } else if (queued && value?.state === 'not-imported') {
    label = 'Waiting to prepare data'
  } else if (value?.state === 'ready') {
    state = 'ready'
    label = 'Ready for analysis'
    details.push(
      s('{tables} tables · {rows} included rows', {
        tables: value.tables,
        rows: value.rows.toLocaleString(),
      }),
    )
  } else if (value?.state === 'needs-review') {
    state = 'attention'
    label = 'Needs a decision'
    details.push(
      s(
        'Review the table headers, included rows, column types and units using Review table data in More actions.',
      ),
    )
  } else if (value?.state === 'changed') {
    state = 'attention'
    label = 'File changed — data needs updating'
    details.push(s('The saved file differs from the prepared table snapshot.'))
    details.push(
      s(
        'Right-click the file and choose Prepare tables for analysis, then review any flagged table decisions.',
      ),
    )
  } else if (value?.state === 'unavailable') {
    state = 'unavailable'
    label = 'Source file unavailable'
  } else if (value?.state === 'failed') {
    state = 'failed'
    label = 'Data preparation failed'
  } else if (value?.state === 'unsupported') {
    state = 'unavailable'
    label = 'Analysis unavailable for this format'
    details.push(s('Native analysis supports XLSX, XLSM, CSV, TSV and JSON tables.'))
  } else if (!value) {
    state = 'busy'
    label = 'Checking file…'
  }
  if (!error && value?.message && state !== 'busy') details.push(value.message)
  if (state === 'failed' || value?.state === 'unavailable')
    details.push(s(fileStatusHelp(error || value?.message || '', 'analysis')))
  // A document that cannot contain native table data needs no second idle badge.
  // Preserve recorded results and active work, and explain all formats in the details dialog.
  const recorded = value && !['not-imported', 'unsupported'].includes(value.state)
  if (!expanded && path && !fileCapabilities(path).analysis && !recorded && !current && !queued)
    return null
  return (
    <FileStatusIcon
      state={state}
      readyIcon="table"
      idleIcon={queued ? undefined : 'table'}
      label={s('Analysis') + ': ' + s(label)}
      details={details}
      expanded={expanded}
    />
  )
}
