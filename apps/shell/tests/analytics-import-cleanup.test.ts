import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { AnalyticsStore } from '../src/main/analytics/store'
import { importFile } from '../src/main/analytics/importer'
import { DEFAULT_ANALYTICS_SETTINGS } from '../src/shared/analytics-api'

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return { ...fs, rm: vi.fn(fs.rm) }
})

it('keeps committed rows available when staging cleanup fails', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nawa-import-'))
  const file = join(root, 'amounts.csv')
  const store = new AnalyticsStore(join(root, 'data.sqlite'))
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    await writeFile(file, 'id,amount\nA,2\nB,5\n')
    vi.mocked(rm).mockRejectedValueOnce(new Error('staging locked'))
    await expect(
      importFile(
        store,
        file,
        [root],
        DEFAULT_ANALYTICS_SETTINGS,
        () => {},
        () => {},
      ),
    ).resolves.toBe('imported')
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('staging'), expect.any(Error))
    expect(store.file(file)?.state).toBe('needs-review')
    const table = store.datasets([file])[0]!
    expect(store.db.prepare(`SELECT count(*) AS n FROM "${table.rawTable}"`).get()?.n).toBe(3)
  } finally {
    warning.mockRestore()
    store.close()
    vi.mocked(rm).mockReset()
    await rm(root, { recursive: true, force: true })
  }
})
