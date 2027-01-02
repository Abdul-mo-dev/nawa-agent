import type { RagFileStatus, RagProgress } from '../../../shared/rag-api'
import type { AnalyticsFileStatus, AnalyticsProgress } from '../../../shared/analytics-api'
import { fileCapabilities } from '../../../shared/file-capabilities'
import { pathKey } from './model'

export function indexedFile(value?: RagFileStatus) {
  return value?.status === 'embedded' && value.chunks > 0 && !value.unsupported
}

type Readiness =
  | 'preparing'
  | 'prepFailed'
  | 'needsReview'
  | 'needsRefresh'
  | 'limitedIndex'
  | 'agentReady'
  | 'readySearch'
  | 'readyTables'
  | 'notPrepared'
export function readiness(
  path: string,
  search?: RagFileStatus,
  table?: AnalyticsFileStatus,
  rag?: RagProgress | null,
  analysis?: AnalyticsProgress | null,
) {
  const support = fileCapabilities(path)
  const id = pathKey(path)
  const job = rag?.running && rag.files?.find((file) => pathKey(file.path) === id)
  const indexing =
    search?.status === 'embedding' ||
    (job && ['pending', 'checking', 'indexing'].includes(job.status))
  const preparing =
    table?.state === 'importing' ||
    (analysis?.running && analysis.current && pathKey(analysis.current) === id)
  const indexed = indexedFile(search) && !indexing
  const approved = table?.state === 'ready' && !preparing
  const needsReview = table?.state === 'needs-review' && !preparing
  const failed =
    search?.status === 'failed' ||
    table?.state === 'failed' ||
    search?.status === 'unavailable' ||
    table?.state === 'unavailable'
  const stale = search?.status === 'stale' || table?.state === 'changed'
  const state: Readiness =
    indexing || preparing
      ? 'preparing'
      : failed
        ? 'prepFailed'
        : needsReview
          ? 'needsReview'
          : stale
            ? 'needsRefresh'
            : indexed && search?.partial
              ? 'limitedIndex'
              : (indexed || approved) &&
                  (!support.search || indexed) &&
                  (!support.analysis || approved)
                ? 'agentReady'
                : indexed
                  ? 'readySearch'
                  : approved
                    ? 'readyTables'
                    : 'notPrepared'
  return { state, indexed, approved, needsReview, failed } as const
}
