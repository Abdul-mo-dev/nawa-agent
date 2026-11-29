import { citedAnalysisId } from '../../../shared/analytics-api'
import type { AnalyticsReadAction, AnalyticsResult } from '../../../shared/analytics-api'
import type { DirectoryCitation, DirectoryEvidence } from '../../../shared/directory-evidence'

interface Candidate {
  id: string
  evidence: DirectoryEvidence[]
  citations?: DirectoryCitation[]
}
interface Client {
  analytics(action: AnalyticsReadAction, payload: unknown): Promise<unknown>
}

/** Reopen host receipts, never reconstruct executed queries from assistant prose or diagnostics. */
export async function analyticalHistoryContext(
  client: Client,
  candidates: readonly Candidate[],
  accepted: readonly string[],
): Promise<string> {
  const allowed = new Set(accepted)
  const references = new Map<string, DirectoryEvidence[]>()
  for (const candidate of candidates) {
    if (!allowed.has(candidate.id)) continue
    for (const citation of candidate.citations ?? []) {
      const resultId = citedAnalysisId(citation.id)
      if (
        resultId &&
        candidate.evidence.some(
          (source) =>
            source.path === citation.path &&
            source.hash === citation.sourceHash &&
            source.analytics?.length,
        )
      ) {
        references.delete(resultId)
        references.set(resultId, candidate.evidence)
      }
    }
  }
  const receipts: Record<string, unknown>[] = []
  const unavailable: string[] = []
  const omitted: string[] = []
  for (const [resultId, evidence] of [...references].slice(-3)) {
    try {
      // The host checks current selection, source hashes and policy generations again.
      const result = (await client.analytics('result', { resultId })) as AnalyticsResult
      if (
        result?.id !== resultId ||
        !Array.isArray(result.sources) ||
        !result.sources.length ||
        !result.sources.every((ref) =>
          evidence.some((source) =>
            source.analytics?.some(
              (prior) =>
                prior.path === ref.path &&
                prior.hash === ref.hash &&
                prior.datasetId === ref.datasetId &&
                prior.generation === ref.generation,
            ),
          ),
        )
      )
        throw new Error('Receipt no longer matches accepted historical evidence.')
      const entry = {
        id: result.id,
        operation: result.operation,
        sources: result.sources,
        request: result.request,
        sql: result.sql,
        parameters: result.parameters,
        population: result.population,
        columns: result.columns,
      }
      if (JSON.stringify({ receipts: [...receipts, entry] }).length > 12_000) omitted.push(resultId)
      else receipts.push(entry)
    } catch {
      unavailable.push(resultId)
    }
  }
  return JSON.stringify({
    receipts,
    unavailable,
    omitted,
    guidance:
      'These are source-checked saved execution receipts, not pending queries. Explain the recorded request/SQL and bound parameters exactly; do not guess or claim executed queries are inaccessible. Use inspect_result for omitted details or another receipt. Retention, source changes or policy changes can make old receipts unavailable. Use the field meanings established by the source.',
  })
}
