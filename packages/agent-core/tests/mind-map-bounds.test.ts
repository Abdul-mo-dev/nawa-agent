import { expect, it } from 'vitest'
import { executeMindMapTool, MIND_MAP_LIMITS, parseMindMapTree } from '../src/mind-map'

it('bounds inspection work for invalid children as well as accepted nodes', () => {
  const children = Array(MIND_MAP_LIMITS.maxEntries + 10).fill(null)
  // A getter beyond the work budget must never run.
  Object.defineProperty(children, MIND_MAP_LIMITS.maxEntries + 1, {
    get() {
      throw new Error('Inspected beyond budget')
    },
  })
  expect(parseMindMapTree({ root: { label: 'Map', children } }, 1).ok).toBe(false)
})

it('handles cycles and trims at the supported depth without unbounded traversal', () => {
  const root: Record<string, unknown> = { label: 'Map' }
  root.children = [root]
  const parsed = parseMindMapTree({ root }, 0)
  expect(parsed.ok).toBe(true)
  if (!parsed.ok) return
  expect(parsed.depth).toBe(MIND_MAP_LIMITS.maxDepth)
  expect(parsed.trimmed).toBe(true)
})

it('keeps diagram content in the display channel and validates citations', () => {
  const result = executeMindMapTool(
    { root: { label: 'Private map title', children: [{ label: 'Topic', block: 7 }] } },
    2,
    'Generate map',
  )
  expect(result.mutated).toBe(false)
  expect(result.output).not.toContain('Private map title')
  expect(result.display?.tree?.children?.[0]?.block).toBeUndefined()
})
