import { describe, expect, it } from 'vitest'
import { runInNewContext } from 'node:vm'
import {
  BRAND_MIGRATION_KEY,
  migrateRendererBrandStorage,
  type BrandMigrationRenderer,
} from '../src/renderer-brand-migration'

function fixture() {
  const old = { 'genoffice.chat.history': 'saved transcript', 'genoffice.zoom': '90' }
  const current = { 'nawa.zoom': '120' }
  let storage: Record<string, string> = current
  const renderer: BrandMigrationRenderer = {
    async loadURL(url) {
      storage = url.startsWith('genoffice-app:') ? old : current
    },
    async executeJavaScript<T>(source: string): Promise<T> {
      const view = { ...storage }
      Object.defineProperties(view, {
        getItem: { value: (key: string) => storage[key] ?? null },
        setItem: {
          value: (key: string, value: string) => {
            storage[key] = value
          },
        },
      })
      return runInNewContext(source, { localStorage: view }) as T
    },
  }
  return { old, current: current as Record<string, string>, renderer }
}

describe('Nawa renderer origin migration', () => {
  it('keeps prior transcripts and current preferences', async () => {
    const { old, current, renderer } = fixture()
    await migrateRendererBrandStorage(renderer, 'docs')
    expect(current['nawa.chat.history']).toBe('saved transcript')
    expect(current['nawa.zoom']).toBe('120')
    expect(old['genoffice.zoom']).toBe('90')
    expect(current[BRAND_MIGRATION_KEY]).toBe('done')
  })
  it('imports only once, so removed conversations cannot reappear', async () => {
    const { current, renderer } = fixture()
    await migrateRendererBrandStorage(renderer, 'docs')
    delete current['nawa.chat.history']
    await migrateRendererBrandStorage(renderer, 'docs')
    expect(current['nawa.chat.history']).toBeUndefined()
  })
  it('treats stored text as data rather than executable source', async () => {
    const { old, current, renderer } = fixture()
    old['genoffice.chat.history'] = '"; throw new Error("untrusted"); //'
    await migrateRendererBrandStorage(renderer, 'docs')
    expect(current['nawa.chat.history']).toBe(old['genoffice.chat.history'])
  })
})
