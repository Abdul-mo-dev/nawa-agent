import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, RefObject, HTMLAttributes } from 'react'
import { useAiPanelPrefs } from './ai-panel-prefs-store'
import { aiPanelPhysicalSide } from './ai-panel-prefs'

const DEFAULT_WIDTH = 440
const MIN_WIDTH = 280
const MIN_CONTENT_WIDTH = 240

function clampPreferredWidth(width: number): number {
  return Math.max(width, MIN_WIDTH)
}

/** Keep the preferred width even while a temporarily narrow viewport displays less. */
export function clampAiPanelWidth(width: number, viewportWidth: number): number {
  const available = Number.isFinite(viewportWidth) ? Math.max(0, viewportWidth) : 0
  const max = Math.max(0, Math.floor(available - MIN_CONTENT_WIDTH))
  const min = Math.min(MIN_WIDTH, max)
  return Math.min(Math.max(Number.isFinite(width) ? width : DEFAULT_WIDTH, min), max)
}

const pixels = (value: string) => Number.parseFloat(value) || 0

/** A flex basis retains a sibling pane's requested width while its visible width shrinks. */
function reservedSiblingWidth(element: HTMLElement, style: CSSStyleDeclaration): number {
  const basis = style.flexBasis.endsWith('px') ? pixels(style.flexBasis) : null
  const decoration =
    style.boxSizing === 'border-box'
      ? 0
      : pixels(style.paddingLeft) +
        pixels(style.paddingRight) +
        pixels(style.borderLeftWidth) +
        pixels(style.borderRightWidth)
  return Math.max(
    0,
    (basis === null ? element.getBoundingClientRect().width : basis + decoration) +
      pixels(style.marginLeft) +
      pixels(style.marginRight),
  )
}

function loadPreferredWidth(storageKey?: string): number {
  if (!storageKey) return DEFAULT_WIDTH
  const saved = Number(localStorage.getItem(storageKey))
  return Number.isFinite(saved) && saved > 0 ? clampPreferredWidth(saved) : DEFAULT_WIDTH
}

export interface AiPanelWidth {
  panelId: string
  asideRef: RefObject<HTMLElement | null>
  resizing: boolean
  startResize: (event: ReactPointerEvent<HTMLDivElement>) => void
  resizerProps: Pick<
    HTMLAttributes<HTMLDivElement>,
    'tabIndex' | 'onKeyDown' | 'aria-valuenow' | 'aria-valuemin' | 'aria-valuemax'
  >
}

/** Shared dock width, pointer drag, and optional per-app persistence. */
export function useAiPanelWidth(
  storageKey?: string,
  open?: boolean,
  layout: 'dock' | 'sheet-grid' = 'dock',
): AiPanelWidth {
  const { side } = useAiPanelPrefs()
  const panelId = useId()
  const [preferredWidth] = useState(() => loadPreferredWidth(storageKey))
  const preferredWidthRef = useRef(preferredWidth)
  const [panelWidth, setPanelWidth] = useState(() =>
    clampAiPanelWidth(preferredWidth, window.innerWidth),
  )
  const [resizing, setResizing] = useState(false)
  const [availableSpace, setAvailableSpace] = useState(window.innerWidth)
  const panelWidthRef = useRef(panelWidth)
  const asideRef = useRef<HTMLElement>(null)
  const resizeCleanupRef = useRef<(() => void) | null>(null)
  const hostSelector = layout === 'sheet-grid' ? '.sheet-body' : '.ai-dock'
  const widthVariable = layout === 'sheet-grid' ? '--copilot-width' : '--ai-panel-width'
  const layoutElements = useCallback(() => {
    const host = asideRef.current?.closest<HTMLElement>(hostSelector) ?? null
    return { host, parent: layout === 'sheet-grid' ? host : (host?.parentElement ?? null) }
  }, [hostSelector, layout])
  const availableWidth = useCallback(() => {
    const { host, parent } = layoutElements()
    if (!parent) return window.innerWidth
    const style = getComputedStyle(parent)
    const bounds = parent.getBoundingClientRect()
    // A renderer can itself be embedded beside the shell's Files pane. Never
    // infer its usable space from the whole window or an overflowing ancestor.
    const visible =
      bounds.width > 0
        ? (Math.max(0, Math.min(bounds.right, window.innerWidth) - Math.max(0, bounds.left)) *
            parent.clientWidth) /
          bounds.width
        : parent.clientWidth
    let available =
      Math.min(parent.clientWidth, visible) - pixels(style.paddingLeft) - pixels(style.paddingRight)
    const panel = layout === 'sheet-grid' ? asideRef.current : host
    const children = [...parent.children].filter((element): element is HTMLElement => {
      if (!(element instanceof HTMLElement)) return false
      const childStyle = getComputedStyle(element)
      return childStyle.display !== 'none' && !['absolute', 'fixed'].includes(childStyle.position)
    })
    available -= Math.max(0, children.length - 1) * pixels(style.columnGap)
    let siblings = 0
    for (const child of children) {
      const childStyle = getComputedStyle(child)
      if (child === panel) {
        available -= pixels(childStyle.marginLeft) + pixels(childStyle.marginRight)
      } else if (
        !child.matches('.app-content, .sheet-main, .file-preview-content') &&
        pixels(childStyle.flexGrow) === 0
      ) {
        siblings += reservedSiblingWidth(child, childStyle)
      }
    }
    // Auxiliary panes yield before the chat and document become unusable. Their
    // flex bases remain intact, so widening restores the requested pane widths.
    const chatMinimum =
      open === false ? 0 : Math.min(MIN_WIDTH, Math.max(0, available - MIN_CONTENT_WIDTH))
    const siblingSpace = Math.max(0, available - MIN_CONTENT_WIDTH - chatMinimum)
    parent.toggleAttribute('data-ai-auxiliary-collapsed', siblingSpace === 0)
    return Math.max(0, available - Math.min(siblings, siblingSpace))
  }, [layoutElements, layout, open])

  const displayWidth = useCallback(
    (width: number) => {
      const { host } = layoutElements()
      const value = `${width}px`
      if (host && host.style.getPropertyValue(widthVariable) !== value)
        host.style.setProperty(widthVariable, value)
      panelWidthRef.current = width
      setPanelWidth(width)
    },
    [layoutElements, widthVariable],
  )

  useLayoutEffect(() => {
    if (open === false) resizeCleanupRef.current?.()
    const onResize = (): void => {
      const available = availableWidth()
      setAvailableSpace(available)
      displayWidth(clampAiPanelWidth(preferredWidthRef.current, available))
    }
    onResize()
    window.addEventListener('resize', onResize)
    const { host, parent } = layoutElements()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onResize)
    const observeLayout = () => {
      observer?.disconnect()
      if (!parent) return
      observer?.observe(parent)
      for (const child of parent.children)
        if (child !== host && child !== asideRef.current) observer?.observe(child)
    }
    observeLayout()
    const mutations =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(() => {
            observeLayout()
            onResize()
          })
    if (parent) mutations?.observe(parent, { childList: true })
    return () => {
      window.removeEventListener('resize', onResize)
      observer?.disconnect()
      mutations?.disconnect()
      parent?.removeAttribute('data-ai-auxiliary-collapsed')
    }
  }, [open, availableWidth, displayWidth, layoutElements])

  useEffect(() => () => resizeCleanupRef.current?.(), [])

  const startResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || open === false) return
    event.preventDefault()
    resizeCleanupRef.current?.()
    const resizer = event.currentTarget
    const dock =
      layout === 'sheet-grid'
        ? asideRef.current
        : (asideRef.current?.closest(hostSelector) ?? asideRef.current)
    const startWidth = dock?.getBoundingClientRect().width || panelWidth
    const startX = event.clientX
    const previousCursor = document.body.style.cursor
    const previousUserSelect = document.body.style.userSelect
    setResizing(true)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const onMove = (pointer: PointerEvent): void => {
      const physicalSide = aiPanelPhysicalSide(side, document.documentElement.dir)
      const delta = (pointer.clientX - startX) * (physicalSide === 'right' ? -1 : 1)
      const width = clampAiPanelWidth(startWidth + delta, availableWidth())
      if (width === panelWidthRef.current) return
      preferredWidthRef.current = clampPreferredWidth(width)
      displayWidth(width)
    }
    let done = false
    const cleanup = (): void => {
      if (done) return
      done = true
      resizeCleanupRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', cleanup)
      window.removeEventListener('pointercancel', cleanup)
      window.removeEventListener('blur', cleanup)
      resizer.removeEventListener('lostpointercapture', cleanup)
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousUserSelect
      setResizing(false)
      if (storageKey) {
        localStorage.setItem(storageKey, String(Math.round(preferredWidthRef.current)))
      }
    }
    resizeCleanupRef.current = cleanup

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', cleanup)
    window.addEventListener('pointercancel', cleanup)
    window.addEventListener('blur', cleanup)
    resizer.addEventListener('lostpointercapture', cleanup)
    try {
      resizer.setPointerCapture(event.pointerId)
    } catch {
      cleanup()
    }
  }

  const maximum = clampAiPanelWidth(availableSpace, availableSpace)
  const resizerProps: AiPanelWidth['resizerProps'] = {
    tabIndex: 0,
    'aria-valuenow': Math.round(panelWidth),
    'aria-valuemin': Math.min(MIN_WIDTH, maximum),
    'aria-valuemax': maximum,
    onKeyDown(event) {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const width =
        event.key === 'Home'
          ? MIN_WIDTH
          : event.key === 'End'
            ? availableWidth()
            : panelWidth +
              (event.key === 'ArrowRight' ? 10 : -10) *
                (aiPanelPhysicalSide(side, document.documentElement.dir) === 'right' ? -1 : 1)
      const clamped = clampAiPanelWidth(width, availableWidth())
      if (clamped === panelWidthRef.current) return
      preferredWidthRef.current = clampPreferredWidth(clamped)
      displayWidth(clamped)
      if (storageKey)
        localStorage.setItem(storageKey, String(Math.round(preferredWidthRef.current)))
    },
  }
  return { panelId, asideRef, resizing, startResize, resizerProps }
}
