import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useDismissablePopover } from '@nawa/ui'

export type HistoryPlacement = 'below' | 'sidebar' | 'beside'
interface Rect {
  top: number
  bottom: number
  left: number
  right: number
}
interface Position {
  top: number
  left: number
  width: number
  height?: number
  maxHeight: number
}

/** Keep history beside the navigation when possible, including mirrored and narrow layouts. */
export function historyPopupPosition({
  anchor,
  sidebar,
  rail,
  placement,
  rtl,
  panel,
  viewportWidth,
  viewportHeight,
}: {
  anchor: Rect
  sidebar?: Rect
  rail?: Rect
  placement: HistoryPlacement
  rtl: boolean
  panel?: Rect
  viewportWidth: number
  viewportHeight: number
}): Position {
  const margin = 12
  const gap = 8
  const maxHeight = Math.max(0, Math.min(560, viewportHeight * 0.7, viewportHeight - margin * 2))
  if (placement === 'beside') {
    const preferredWidth = 300
    const leftSpace = anchor.left - margin - gap
    const rightSpace = viewportWidth - anchor.right - margin - gap
    const available = Math.max(leftSpace, rightSpace)
    if (available >= 240) {
      const openLeft = leftSpace === rightSpace ? rtl : leftSpace > rightSpace
      const width = Math.min(preferredWidth, available)
      const height = panel ? Math.min(viewportHeight, panel.bottom - panel.top) : maxHeight
      return {
        left: openLeft ? anchor.left - gap - width : anchor.right + gap,
        top: panel
          ? Math.max(0, Math.min(panel.top, anchor.top, viewportHeight - height))
          : Math.max(margin, Math.min(anchor.top, viewportHeight - margin - height)),
        width,
        height,
        maxHeight: height,
      }
    }
    // Neither side can fit the search controls. Keep the trigger reachable above or below.
    const below = viewportHeight - anchor.bottom - gap - margin
    const above = anchor.top - gap - margin
    const height = Math.max(0, Math.min(maxHeight, Math.max(above, below)))
    const width = Math.max(0, Math.min(preferredWidth, viewportWidth - margin * 2))
    return {
      left: Math.max(
        margin,
        Math.min(rtl ? anchor.left : anchor.right - width, viewportWidth - margin - width),
      ),
      top: below >= above ? anchor.bottom + gap : anchor.top - gap - height,
      width,
      height,
      maxHeight: height,
    }
  }
  const beside = placement === 'sidebar'
  const railBounds = beside ? rail : undefined
  let width = Math.max(0, Math.min(railBounds ? 300 : 420, viewportWidth - margin * 2))
  const edge = railBounds ?? sidebar ?? anchor
  if (beside) {
    const available = rtl ? edge.left - gap - margin : viewportWidth - edge.right - gap - margin
    // At narrow widths the popup may overlap navigation so its contents remain usable.
    if (available >= 240) width = Math.min(width, available)
  }
  const desiredLeft = beside
    ? rtl
      ? edge.left - width - gap
      : edge.right + gap
    : rtl
      ? anchor.left
      : anchor.right - width
  const left = Math.max(margin, Math.min(desiredLeft, viewportWidth - width - margin))
  if (railBounds) {
    // The rail shares the main panel's grid row, below the window title bar.
    const top = Math.max(0, railBounds.top)
    const height = Math.max(0, Math.min(railBounds.bottom, viewportHeight) - top)
    return { left, top, width, height, maxHeight: height }
  }
  return {
    left,
    top: Math.max(
      margin,
      Math.min(beside ? anchor.top : anchor.bottom + gap, viewportHeight - maxHeight - margin),
    ),
    width,
    maxHeight,
  }
}

function historyHost(anchor: HTMLElement) {
  return (
    anchor.closest('.nawa-workspace-control-panel, .ex-explorer-navigation') ??
    anchor.closest('.ex-desktop-body')?.querySelector('.ex-desktop-center')
  )
}

function focusAnchor(anchor: HTMLElement | null) {
  if (!anchor?.isConnected) return
  const control = anchor.matches('button, [tabindex]')
    ? anchor
    : anchor.querySelector<HTMLElement>('button:not(:disabled), [tabindex]:not([tabindex="-1"])')
  control?.focus({ preventScroll: true })
}

export function useHistoryPopup({
  anchorRef,
  placement,
  rtl,
  onClose,
  enabled = true,
}: {
  anchorRef: RefObject<HTMLElement | null>
  placement: HistoryPlacement
  rtl: boolean
  onClose: () => void
  enabled?: boolean
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<Position | null>(null)
  const closed = useRef(onClose)
  closed.current = onClose
  const focused = useRef(false)
  const positioned = position !== null
  const update = useCallback(() => {
    if (!enabled) return
    const anchor = anchorRef.current
    if (!anchor) return
    const navigation =
      anchor.closest('.nawa-shell-rail') ??
      anchor.closest('.ex-navigation') ??
      anchor.closest('.ex-quick-nav')
    const bounds = navigation?.getBoundingClientRect()
    const next = historyPopupPosition({
      anchor: anchor.getBoundingClientRect(),
      panel: placement === 'beside' ? historyHost(anchor)?.getBoundingClientRect() : undefined,
      sidebar: bounds,
      rail: navigation?.classList.contains('nawa-shell-rail') ? bounds : undefined,
      placement,
      rtl,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    })
    const desktop = anchor.closest('.ex-desktop-body')
    if (desktop && placement !== 'below') {
      const header = desktop.querySelector(':scope > .tab-bar')?.getBoundingClientRect()
      const footer = desktop.querySelector(':scope > .ex-app-footer')?.getBoundingClientRect()
      const bottom = Math.min(
        next.top + next.maxHeight,
        footer?.height ? footer.top : window.innerHeight,
      )
      next.top = Math.max(next.top, header?.bottom ?? 0)
      next.maxHeight = Math.max(0, bottom - next.top)
      if (next.height !== undefined) next.height = next.maxHeight
    }
    setPosition((old) =>
      old &&
      old.top === next.top &&
      old.left === next.left &&
      old.width === next.width &&
      old.height === next.height &&
      old.maxHeight === next.maxHeight
        ? old
        : next,
    )
  }, [anchorRef, enabled, placement, rtl])

  // The trigger may be replaced by a portal after switching conversations or chat mode.
  useLayoutEffect(() => {
    update()
  })
  useEffect(() => {
    if (!enabled) return
    const navigation =
      anchorRef.current?.closest('.nawa-shell-rail') ??
      anchorRef.current?.closest('.ex-navigation') ??
      anchorRef.current?.closest('.ex-quick-nav')
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    if (navigation) observer?.observe(navigation)
    anchorRef.current
      ?.closest('.ex-desktop-body')
      ?.querySelectorAll(':scope > .tab-bar, :scope > .ex-app-footer')
      .forEach((element) => observer?.observe(element))
    if (anchorRef.current) observer?.observe(anchorRef.current)
    const host = placement === 'beside' && anchorRef.current && historyHost(anchorRef.current)
    if (host && host !== navigation) observer?.observe(host)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchorRef, enabled, update, placement])

  useDismissablePopover(enabled, onClose, { inside: () => [anchorRef.current, panelRef.current] })
  useLayoutEffect(() => {
    if (!focused.current && panelRef.current) {
      focused.current = true
      panelRef.current
        .querySelector<HTMLElement>('.nawa-history-search-toggle, input[type="search"]')
        ?.focus({ preventScroll: true })
    }
  })
  useEffect(() => {
    if (!enabled) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      focusAnchor(anchorRef.current)
      closed.current()
    }
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('keydown', escape)
    }
  }, [anchorRef, enabled])
  useEffect(() => {
    if (!enabled) return
    const panel = panelRef.current
    if (!panel) return
    // Closing the chat drawer restores its previous focus during effect cleanup.
    // Finish this handoff on the next frame, unless the user has already moved on.
    let interacted = false
    const interact = () => {
      interacted = true
    }
    window.addEventListener('pointerdown', interact, true)
    window.addEventListener('keydown', interact, true)
    const frame = window.requestAnimationFrame(() => {
      if (!interacted && panel.isConnected)
        panel
          .querySelector<HTMLElement>('.nawa-history-search-toggle, input[type="search"]')
          ?.focus({ preventScroll: true })
    })
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('pointerdown', interact, true)
      window.removeEventListener('keydown', interact, true)
      const active = document.activeElement
      if (active === document.body || panel.contains(active)) focusAnchor(anchorRef.current)
    }
  }, [anchorRef, enabled, positioned])
  return { panelRef, position }
}
