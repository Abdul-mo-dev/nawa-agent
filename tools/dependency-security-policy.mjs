/** Fail closed on unreviewed advisories, version drift and expired mitigations. */
export function evaluateAudit(audit, policy, installedVersion, now = new Date(), packages) {
  if (audit.error || !audit.vulnerabilities || audit.auditReportVersion !== 2)
    throw new Error('The registry did not return a complete npm audit report.')
  const reviewed = new Set()
  const failures = []
  for (const vulnerability of Object.values(audit.vulnerabilities)) {
    if (!Array.isArray(vulnerability?.via) || !vulnerability.via.length)
      throw new Error('The registry returned a vulnerability with incomplete advisory details.')
    for (const advisory of vulnerability.via) {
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
        (rule.reviewedRuntime &&
          !reviewCoversAudit(rule, advisory, vulnerability.nodes, packages)) ||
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

function reviewCoversAudit(rule, advisory, nodes, packages) {
  return (
    advisory.range === rule.affectedRange &&
    advisory.severity === rule.severity &&
    Array.isArray(nodes) &&
    nodes.length > 0 &&
    nodes.every(
      (path) =>
        typeof path === 'string' &&
        packages?.[path]?.dev === true &&
        isPackage(path, packages[path], rule.package),
    )
  )
}

export function isPackage(path, entry, name) {
  return (
    entry?.name === name ||
    path === `node_modules/${name}` ||
    path.endsWith(`/node_modules/${name}`)
  )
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
    const entries = Object.entries(lock.packages).filter(([path, entry]) =>
      isPackage(path, entry, rule.package),
    )
    const runtime = entries.filter(([, entry]) => entry?.dev !== true)
    // The exact location and version both matter when the same package is also shipped.
    const approvedRuntime = rule.reviewedRuntime ?? {}
    if (
      !entries.length ||
      runtime.length !== Object.keys(approvedRuntime).length ||
      runtime.some(([path, entry]) => !entry?.version || approvedRuntime[path] !== entry.version)
    )
      throw new Error(
        `${rule.package}: development-only mitigation no longer applies; review production reachability.`,
      )
    if (
      !matchesReviewedVersions(
        rule,
        entries.map(([, entry]) => entry.version),
      )
    )
      throw new Error(`${rule.package}: locked versions changed; review the dependency tree.`)
    if (
      !Number.isFinite(Date.parse(rule.reviewedAt)) ||
      !Number.isFinite(Date.parse(rule.reviewBy)) ||
      Date.parse(rule.reviewedAt) >= Date.parse(rule.reviewBy)
    )
      throw new Error(`${rule.package}: invalid mitigation review dates.`)
  }
}
