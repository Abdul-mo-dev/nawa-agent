// Modified for Nawa: one filter capability decision for UI and agent operations.
import { largeFilterOwnsSpan } from './large-filter-state'
import type { LazyWorkbookState } from './univer-state'

export function sheetFilterMode(
  state: LazyWorkbookState,
  sheetId: string,
): 'resident' | 'projection' | 'loading' {
  if (state.editJournal.sheets.added.has(sheetId)) return 'resident'
  if (state.flags.preloadRunning) return 'loading'
  // A projected filter compares raw source values. Keep that interpretation
  // after Full Load until the filter is removed, rather than reinterpret date
  // serial criteria as displayed dates midway through its lifetime.
  if (largeFilterOwnsSpan(state, sheetId)) return 'projection'
  if (state.flags.preloadComplete) return 'resident'
  // Formula mode preloads automatically. Value mode does not: workbooks
  // above its smaller budget need projections even when Full Load is offered.
  return state.formulaMode ? 'loading' : 'projection'
}

/** Row completeness is independent of the live-formula budget. */
export function isSheetFilterReady(state: LazyWorkbookState, sheetId: string): boolean {
  return sheetFilterMode(state, sheetId) !== 'loading'
}
