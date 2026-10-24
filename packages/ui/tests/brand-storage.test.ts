import { describe, expect, it } from 'vitest'
import { migrateLegacyBrandStorage } from '../src/brand-storage'

function storageWith(entries: [string, string][]) {
  const values = new Map(entries)
  return {
    values,
    get length() {
      return values.size
    },
    key(index: number) {
      return [...values.keys()][index] ?? null
    },
    getItem(key: string) {
      return values.get(key) ?? null
    },
    setItem(key: string, value: string) {
      values.set(key, value)
    },
  }
}

describe('legacy browser preference migration', () => {
  it('copies old names while retaining existing preferences and original data', () => {
    const storage = storageWith([
      ['genoffice.theme', 'dark'],
      ['nawa.theme', 'light'],
      ['GENOFFICE_TOKEN', 'saved-token'],
      ['GenOffice.chat', 'saved-conversation'],
      ['unrelated', 'keep'],
    ])
    expect(migrateLegacyBrandStorage(storage)).toBe(2)
    expect(storage.getItem('nawa.theme')).toBe('light')
    expect(storage.getItem('NAWA_TOKEN')).toBe('saved-token')
    expect(storage.getItem('Nawa.chat')).toBe('saved-conversation')
    expect(storage.getItem('GENOFFICE_TOKEN')).toBe('saved-token')
    expect(storage.getItem('unrelated')).toBe('keep')
  })

  it('does not restore a deleted credential or conversation on the next launch', () => {
    const storage = storageWith([
      ['genoffice.token', 'saved-token'],
      ['genoffice.chat', 'saved-conversation'],
    ])
    expect(migrateLegacyBrandStorage(storage)).toBe(2)
    storage.values.delete('nawa.token')
    storage.values.delete('nawa.chat')
    expect(migrateLegacyBrandStorage(storage)).toBe(0)
    expect(storage.getItem('nawa.token')).toBeNull()
    expect(storage.getItem('nawa.chat')).toBeNull()
  })

  it('records completion separately for each storage area', () => {
    const local = storageWith([])
    const session = storageWith([['genoffice.session', 'active']])
    expect(migrateLegacyBrandStorage(local)).toBe(0)
    expect(migrateLegacyBrandStorage(session)).toBe(1)
    expect(session.getItem('nawa.session')).toBe('active')
  })
})
