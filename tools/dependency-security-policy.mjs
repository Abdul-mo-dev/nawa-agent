/** Fail closed on unreviewed advisories, version drift and expired mitigations. */
export function evaluateAudit(audit, policy, installedVersion, now = new Date()) {
  if (audit.error || !audit.vulnerabilities || audit.auditReportVersion !== 2)
    throw new Error('The registry did not return a complete npm audit report.')
  const reviewed = new Set()
  const failures = []
  for (const vulnerability of Object.values(audit.vulnerabilities)) {
    for (const advisory of vulnerability.via ?? []) {
      if (typeof advisory === 'string') {
        if (!audit.vulnerabilities[advisory])
          throw new Error(`Incomplete dependency advisory chain: ${advisory}`)
        continue
      }
      const id = advisory.url?.split('/').pop()
      const rule = policy.mitigations.find((item) => item.advisory === id)
      const version = installedVersion(advisory.name)
      if (
        !rule ||
        rule.package !== advisory.name ||
        !matchesReviewedVersions(rule, version) ||
        advisory.severity === 'critical' ||
        !Number.isFinite(Date.parse(rule.reviewBy)) ||
        Date.parse(rule.reviewBy) <= now.getTime() ||
        !rule.reason?.trim() ||
        !rule.evidence?.length
      ) {
        failures.push(`${id ?? 'unknown advisory'} (${advisory.name}@${version ?? 'missing'})`)
      } else reviewed.add(`${id}: ${rule.reason}`)
    }
  }
  if (failures.length) throw new Error(`Unmitigated dependency advisories:\n${failures.join('\n')}`)
  return [...reviewed]
}

function matchesReviewedVersions(rule, installed) {
  // A build tree can contain several incompatible major versions. Review the
  // exact set explicitly; missing installs, partial matches, and drift fail.
  if (rule.version !== undefined && rule.versions !== undefined) return false
  const expected = rule.versions ?? (rule.version === undefined ? [] : [rule.version])
  const actual = typeof installed === 'string' ? [installed] : installed
  if (!Array.isArray(expected) || !Array.isArray(actual) || !expected.length || !actual.length)
    return false
  if ([...expected, ...actual].some((value) => typeof value !== 'string' || !value.trim()))
    return false
  return (
    JSON.stringify([...new Set(expected)].sort()) === JSON.stringify([...new Set(actual)].sort())
  )
}

/** Enforce the reachability premise in the release gate, including when registry advisories disappear. */
export function assertDevelopmentOnlyMitigations(lock, policy) {
  if (!lock?.packages || typeof lock.packages !== 'object' || Array.isArray(lock.packages))
    throw new Error('A complete lockfile is required for dependency reachability review.')
  for (const rule of policy.mitigations) {
    if (rule.developmentOnly !== true) continue
    const entries = Object.entries(lock.packages).filter(([path]) =>
      path.endsWith(`node_modules/${rule.package}`),
    )
    if (!entries.length || entries.some(([, entry]) => entry?.dev !== true))
      throw new Error(
        `${rule.package}: development-only mitigation no longer applies; review production reachability.`,
      )
    if (
      !Number.isFinite(Date.parse(rule.reviewedAt)) ||
      Date.parse(rule.reviewedAt) >= Date.parse(rule.reviewBy)
    )
      throw new Error(`${rule.package}: invalid mitigation review dates.`)
  }
}
