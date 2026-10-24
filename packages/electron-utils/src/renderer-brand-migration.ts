/** Storage migration uses an isolated, hidden renderer without a preload or document content. */
export interface BrandMigrationRenderer {
  loadURL(url: string): Promise<unknown>
  executeJavaScript<T>(script: string): Promise<T>
}

export const BRAND_MIGRATION_PATH = '/__nawa_brand_migration__'
export const BRAND_MIGRATION_KEY = 'nawa.brand-migration.v1'

export async function migrateRendererBrandStorage(
  renderer: BrandMigrationRenderer,
  host: string,
): Promise<void> {
  await renderer.loadURL(`nawa-app://${host}${BRAND_MIGRATION_PATH}`)
  if (
    await renderer.executeJavaScript<boolean>(
      `localStorage.getItem(${JSON.stringify(BRAND_MIGRATION_KEY)}) === 'done'`,
    )
  )
    return
  await renderer.loadURL(`genoffice-app://${host}${BRAND_MIGRATION_PATH}`)
  const entries = await renderer.executeJavaScript<[string, string][]>(
    'Object.keys(localStorage).map(key => [key, localStorage.getItem(key)]).filter(entry => typeof entry[1] === "string")',
  )
  await renderer.loadURL(`nawa-app://${host}${BRAND_MIGRATION_PATH}`)
  // JSON is passed as a JavaScript value, never interpolated into an HTML document.
  await renderer.executeJavaScript(`(() => {
    const entries = ${JSON.stringify(entries)};
    for (const [key, value] of entries) {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
      const renamed = key.replace(/genoffice/gi, name => name === 'GENOFFICE' ? 'NAWA' : name === 'genoffice' ? 'nawa' : 'Nawa');
      if (localStorage.getItem(renamed) === null) localStorage.setItem(renamed, value);
    }
    localStorage.setItem(${JSON.stringify(BRAND_MIGRATION_KEY)}, 'done');
  })()`)
}
