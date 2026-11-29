import { expect, it, vi } from 'vitest'
import { refreshCsvDigest } from '../src/main/csv-digest'

const stat = vi.hoisted(() => vi.fn())
vi.mock('node:fs', () => ({ statSync: stat }))

it('distinguishes adjacent 64-bit file IDs that collide as JavaScript numbers', () => {
  const first = 9_007_199_254_740_992n,
    second = first + 1n
  expect(Number(first)).toBe(Number(second))
  stat.mockImplementation((path: string, options?: { bigint?: boolean }) => {
    const ino = path === 'source.csv' ? second : first
    return options?.bigint ? { ino, dev: 1n } : { ino: Number(ino), dev: 1 }
  })
  const sessions = new Map([
    ['different', { csvSourcePath: 'source.csv', csvSourceSha: 'keep' }],
    ['same', { csvSourcePath: 'target.csv', csvSourceSha: 'old' }],
  ])
  refreshCsvDigest(sessions, 'target.csv', 'fresh')
  expect(sessions.get('different')?.csvSourceSha).toBe('keep')
  expect(sessions.get('same')?.csvSourceSha).toBe('fresh')
})
