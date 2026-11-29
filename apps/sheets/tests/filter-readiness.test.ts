import { describe, expect, it } from 'vitest'
import { sheetFilterMode, isSheetFilterReady } from '../src/renderer/filter-readiness'
import { largeFilterSheet, resetLargeFilter } from '../src/renderer/large-filter-state'
import type { LazyWorkbookState } from '../src/renderer/univer-state'

function state(formulaMode = false): LazyWorkbookState {
  return {
    formulaMode,
    flags: { preloadComplete: false, preloadRunning: false },
    editJournal: { sheets: { added: new Set() }, structuralOps: new Map() },
    file: { sheets: [{ id: 's1', rowCount: 30_001, columnCount: 2 }] },
  } as unknown as LazyWorkbookState
}

describe('filter readiness', () => {
  it('projects the middle-size value-mode workbook without requiring Full Load', () => {
    const workbook = state()
    expect(sheetFilterMode(workbook, 's1')).toBe('projection')
    expect(isSheetFilterReady(workbook, 's1')).toBe(true)
  })
  it('waits for automatic formula-mode preloading and then uses resident data', () => {
    const workbook = state(true)
    expect(sheetFilterMode(workbook, 's1')).toBe('loading')
    workbook.flags.preloadComplete = true
    expect(sheetFilterMode(workbook, 's1')).toBe('resident')
  })
  it('pauses projected filter edits during an explicit full preload', () => {
    const workbook = state()
    workbook.flags.preloadRunning = true
    expect(sheetFilterMode(workbook, 's1')).toBe('loading')
    expect(isSheetFilterReady(workbook, 's1')).toBe(false)
  })
  it('keeps projected date criteria in raw-value mode after Full Load until filter removal', () => {
    const workbook = state()
    largeFilterSheet(workbook, 's1').active = true
    workbook.flags.preloadComplete = true
    expect(sheetFilterMode(workbook, 's1')).toBe('projection')
    resetLargeFilter(workbook, 's1')
    expect(sheetFilterMode(workbook, 's1')).toBe('resident')
  })
})
