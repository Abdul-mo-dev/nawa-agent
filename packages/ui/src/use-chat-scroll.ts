import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'

const bottomGap = (node: HTMLElement) => node.scrollHeight - node.scrollTop - node.clientHeight

/** Follow a growing answer only while the reader remains at its end. */
export function useChatScroll({
  viewportRef,
  contentRef,
  active = true,
  resetKey,
  updateKey,
}: {
  viewportRef: RefObject<HTMLDivElement | null>
  contentRef: RefObject<HTMLDivElement | null>
  active?: boolean
  resetKey: unknown
  updateKey: unknown
}) {
  const following = useRef(true)
  const shown = useRef(active)
  shown.current = active
  const previousHeight = useRef(0)
  const userScroll = useRef(false)
  const position = useRef({ node: null as HTMLElement | null, top: 0 })
  const prepend = useRef<{ height: number; top: number } | null>(null)
  const [showJumpToLatest, setShowJumpToLatest] = useState(false)
  const synchronize = useCallback(() => {
    const node = viewportRef.current
    if (!shown.current || !node) return
    // Some editors replace the log with a collapsed rail. Keep the reading
    // position when its DOM node returns, without changing the follow intent.
    if (position.current.node !== node && !following.current) node.scrollTop = position.current.top
    if (prepend.current) {
      const anchor = prepend.current
      node.scrollTop = anchor.top + node.scrollHeight - anchor.height
      prepend.current = null
    } else if (following.current) {
      node.scrollTop = Math.max(0, node.scrollHeight - node.clientHeight)
    }
    position.current = { node, top: node.scrollTop }
    previousHeight.current = node.scrollHeight
    if (bottomGap(node) <= 48) following.current = true
    setShowJumpToLatest(!following.current && bottomGap(node) > 48)
  }, [viewportRef])

  useLayoutEffect(() => {
    following.current = true
    prepend.current = null
    userScroll.current = false
    position.current = { node: null, top: 0 }
    setShowJumpToLatest(false)
    synchronize()
  }, [resetKey, synchronize])

  useLayoutEffect(() => {
    const node = viewportRef.current
    if (active && node && !following.current) node.scrollTop = position.current.top
    synchronize()
  }, [active, viewportRef, synchronize])

  useLayoutEffect(() => {
    synchronize()
  }, [updateKey, synchronize])

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    const content = contentRef.current
    if (!active || !viewport || !content) return
    let frame: number | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const resized = () => {
      if (frame !== undefined || timer !== undefined) return
      if (prepend.current?.height === viewport.scrollHeight) return
      if (typeof requestAnimationFrame === 'function') {
        frame = requestAnimationFrame(() => {
          frame = undefined
          synchronize()
        })
      } else {
        timer = setTimeout(() => {
          timer = undefined
          synchronize()
        }, 0)
      }
    }
    const markScroll = () => {
      userScroll.current = true
    }
    const pointer = (event: PointerEvent) => {
      if (event.target === viewport) markScroll()
      if (event.target instanceof Element && event.target.closest('summary, button[aria-expanded]'))
        following.current = false
    }
    const key = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (
        ['Enter', ' '].includes(event.key) &&
        event.target instanceof Element &&
        event.target.closest('summary, button[aria-expanded]')
      )
        following.current = false
      if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '].includes(event.key))
        markScroll()
    }
    viewport.addEventListener('wheel', markScroll, { passive: true })
    viewport.addEventListener('touchmove', markScroll, { passive: true })
    viewport.addEventListener('pointerdown', pointer, { passive: true })
    viewport.addEventListener('keydown', key)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resized)
    observer?.observe(viewport)
    observer?.observe(content)
    return () => {
      observer?.disconnect()
      if (frame !== undefined) cancelAnimationFrame(frame)
      if (timer !== undefined) clearTimeout(timer)
      viewport.removeEventListener('wheel', markScroll)
      viewport.removeEventListener('touchmove', markScroll)
      viewport.removeEventListener('pointerdown', pointer)
      viewport.removeEventListener('keydown', key)
    }
  }, [active, resetKey, viewportRef, contentRef, synchronize])

  const onScroll = useCallback(() => {
    const node = viewportRef.current
    if (!shown.current || !node || prepend.current) return
    // Browser anchoring can emit scroll during a preview resize. Keep the
    // existing follow intent unless the user actually scrolled away.
    if (following.current && node.scrollHeight !== previousHeight.current && !userScroll.current)
      return
    following.current = bottomGap(node) <= 48
    position.current = { node, top: node.scrollTop }
    previousHeight.current = node.scrollHeight
    userScroll.current = false
    setShowJumpToLatest(!following.current)
  }, [viewportRef])

  const followLatest = useCallback(() => {
    following.current = true
    prepend.current = null
    userScroll.current = false
    setShowJumpToLatest(false)
    synchronize()
  }, [synchronize])
  const capturePrependAnchor = useCallback(() => {
    const node = viewportRef.current
    if (!node) return
    following.current = false
    prepend.current = { height: node.scrollHeight, top: node.scrollTop }
  }, [viewportRef])

  return {
    viewportRef,
    contentRef,
    onScroll,
    jumpToLatest: followLatest,
    followLatest,
    showJumpToLatest,
    capturePrependAnchor,
  }
}

export type ChatScrollController = ReturnType<typeof useChatScroll>
