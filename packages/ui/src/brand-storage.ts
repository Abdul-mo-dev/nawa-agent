const BRAND_STORAGE_MIGRATION_KEY = 'nawa.brand-storage.v1'

/** Copy legacy preference keys once, preserving later deletions and current choices. */
export function migrateLegacyBrandStorage(
  storage: Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem'>,
): number {
  if (storage.getItem(BRAND_STORAGE_MIGRATION_KEY) === 'done') return 0
  const entries: [string, string][] = []
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index)
    if (!key || !/genoffice/i.test(key)) continue
    const value = storage.getItem(key)
    if (value !== null) entries.push([key, value])
  }
  let copied = 0
  for (const [key, value] of entries) {
    const renamed = key.replace(/genoffice/gi, (name) =>
      name === 'GENOFFICE' ? 'NAWA' : name === 'genoffice' ? 'nawa' : 'Nawa',
    )
    if (storage.getItem(renamed) === null) {
      storage.setItem(renamed, value)
      copied++
    }
  }
  storage.setItem(BRAND_STORAGE_MIGRATION_KEY, 'done')
  return copied
}

// Imported before application modules so module-level preference reads see migrated keys.
if (typeof window !== 'undefined') {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      migrateLegacyBrandStorage(window[name])
    } catch {
      /* Storage may be disabled. */
    }
  }
}
