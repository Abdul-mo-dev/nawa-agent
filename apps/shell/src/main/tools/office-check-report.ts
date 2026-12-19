export function checkMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ').slice(0, 1000)
}

export const SLIDE_AUDIT_LIMITATION =
  'Layout audit uses approximate geometry and text metrics; visual and factual content still require review.'

type OfficeCheckReport =
  | { error: string }
  | {
      passed: boolean
      issues: string[]
      warnings: string[]
      errors: number
      warningCount: number
    }

/** Both Workspace and Pi use the same native CLI report contract. */
export function officeCheckReport(
  detail: Record<string, unknown> | undefined,
  slides: boolean,
): OfficeCheckReport {
  if (
    !detail ||
    !Array.isArray(detail.issues) ||
    !detail.counts ||
    typeof detail.counts !== 'object'
  )
    return { error: 'The Office checker returned an incomplete report.' } as const
  const counts = detail.counts as Record<string, unknown>
  const levels = slides ? ['error', 'warning'] : ['error', 'warning', 'info']
  if (!levels.every((level) => Number.isSafeInteger(counts[level]) && Number(counts[level]) >= 0))
    return { error: 'The Office checker returned an invalid report.' } as const
  const observed: Record<string, number> = { error: 0, warning: 0, info: 0 }
  const issues: string[] = []
  const warnings: string[] = []
  for (const value of detail.issues) {
    if (
      !value ||
      typeof value !== 'object' ||
      !levels.includes(value.level) ||
      typeof value.message !== 'string'
    )
      return { error: 'The Office checker returned an invalid finding.' } as const
    observed[value.level]++
    const issue = checkMessage(
      [value.level, value.path, value.message]
        .filter((part) => typeof part === 'string')
        .join(': '),
    )
    if (issues.length < 20) issues.push(issue)
    if (value.level !== 'info' && warnings.length < 20) warnings.push(issue)
  }
  const truncated = !slides && typeof detail.truncated === 'string' && detail.truncated.length > 0
  if (
    levels.some(
      (level) =>
        observed[level] > Number(counts[level]) ||
        (!truncated && observed[level] !== Number(counts[level])),
    )
  )
    return { error: 'The Office checker returned inconsistent finding counts.' } as const
  return {
    passed: Number(counts.error) === 0 && Number(counts.warning) === 0,
    issues,
    warnings,
    errors: Number(counts.error),
    warningCount: Number(counts.warning),
  } as const
}
