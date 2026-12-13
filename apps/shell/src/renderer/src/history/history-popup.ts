import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useDismissablePopover } from '@nawa/ui'

export type HistoryPlacement = 'below' | 'sidebar'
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
  viewportWidth,
  viewportHeight,
}: {
  anchor: Rect
  sidebar?: Rect
  rail?: Rect
  placement: HistoryPlacement
  rtl: boolean
  viewportWidth: number
  viewportHeight: number
}): Position {
  const margin = 12
  const gap = 8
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
  const maxHeight = Math.max(0, Math.min(560, viewportHeight * 0.7, viewportHeight - margin * 2))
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
      sidebar: bounds,
      rail: navigation?.classList.contains('nawa-shell-rail') ? bounds : undefined,
      placement,
      rtl,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    })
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
    if (anchorRef.current) observer?.observe(anchorRef.current)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchorRef, enabled, update])

  useDismissablePopover(enabled, onClose, { inside: () => [anchorRef.current, panelRef.current] })
  useLayoutEffect(() => {
    if (!focused.current && panelRef.current) {
      focused.current = true
      panelRef.current
        .querySelector<HTMLInputElement>('input[type="search"]')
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
          .querySelector<HTMLInputElement>('input[type="search"]')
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
