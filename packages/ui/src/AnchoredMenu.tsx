import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useDismissablePopover } from './popover-dismiss'

const menuItems =
  ':is([role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]):not(:disabled):not([aria-disabled="true"])'

interface AnchoredProps {
  id?: string
  anchor: HTMLElement | null
  className: string
  label: string
  onClose(): void
  children: ReactNode
  heightLimit?: (viewportHeight: number) => number
  open?: boolean
  placement?: 'above' | 'below'
  align?: 'left' | 'right'
}

/** A popup in the browser's top layer, outside ancestor overflow and stacking contexts. */
export function AnchoredPopover({
  id,
  anchor,
  className,
  label,
  onClose,
  children,
  heightLimit,
  open = true,
  placement,
  align,
  role = 'region',
}: AnchoredProps & { role?: 'menu' | 'region' }) {
  const menu = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const limit = useRef(heightLimit)
  limit.current = heightLimit
  const [position, setPosition] = useState<{ top: number; left: number; maxHeight: number }>()
  useDismissablePopover(open, onClose, { inside: () => [anchor, menu.current] })

  useLayoutEffect(() => {
    const element = menu.current
    if (!open || !element || !anchor) return
    element.showPopover?.()
    const update = () => {
      const trigger = anchor.getBoundingClientRect()
      const size = element.getBoundingClientRect()
      const below = window.innerHeight - trigger.bottom - 12
      const above = trigger.top - 12
      const minimumUsableHeight = Math.min(size.height, 120)
      const openBelow =
        placement === 'below'
          ? below >= minimumUsableHeight || below >= above
          : placement === 'above'
            ? above < minimumUsableHeight && below > above
            : size.height <= below || below >= above
      const maxHeight = Math.max(
        0,
        Math.min(
          window.innerHeight - 16,
          limit.current?.(window.innerHeight) ?? Infinity,
          openBelow ? below : above,
        ),
      )
      const height = Math.min(size.height, maxHeight)
      const left =
        align === 'left' || (align !== 'right' && getComputedStyle(anchor).direction === 'rtl')
          ? trigger.left
          : trigger.right - size.width
      setPosition({
        top: Math.max(
          8,
          Math.min(
            openBelow ? trigger.bottom + 4 : trigger.top - height - 4,
            window.innerHeight - height - 8,
          ),
        ),
        left: Math.max(8, Math.min(left, window.innerWidth - size.width - 8)),
        maxHeight,
      })
    }
    update()
    // Arrow keys move within an action menu. Tab leaves it as a single control.
    if (role === 'menu') {
      for (const item of element.querySelectorAll<HTMLElement>(menuItems)) item.tabIndex = -1
    }
    const firstControl =
      role === 'menu'
        ? (element.querySelector<HTMLElement>(
            '[role="menuitemradio"][aria-checked="true"]:not(:disabled)',
          ) ?? element.querySelector<HTMLElement>(menuItems))
        : element.querySelector<HTMLElement>(
            'input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), summary, a[href], [tabindex="0"]',
          )
    if (!firstControl) element.tabIndex = -1
    ;(firstControl ?? element).focus({ preventScroll: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(element)
    const scroll = (event: Event) => {
      if (event.target instanceof Node && element.contains(event.target)) return
      close.current()
    }
    window.addEventListener('resize', update)
    window.addEventListener('scroll', scroll, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', scroll, true)
      const active = document.activeElement
      const restoreFocus = active === document.body || active === anchor || element.contains(active)
      element.hidePopover?.()
      if (restoreFocus && anchor.isConnected) anchor.focus({ preventScroll: true })
    }
  }, [anchor, role, open, placement, align])

  return (
    <div
      ref={menu}
      id={id}
      popover="manual"
      role={role}
      aria-label={label}
      className={className}
      style={{
        boxSizing: 'border-box',
        position: 'fixed',
        inset: 'auto',
        margin: 0,
        minWidth: 'min(190px, calc(100vw - 16px))',
        maxWidth: 'calc(100vw - 16px)',
        maxHeight: Math.max(
          0,
          Math.min(window.innerHeight - 16, heightLimit?.(window.innerHeight) ?? Infinity),
        ),
        overflowY: 'auto',
        ...position,
        ...(!open ? { display: 'none' } : {}),
      }}
      onBlurCapture={(event) => {
        const next = event.relatedTarget
        if (next instanceof Node && next !== anchor && !event.currentTarget.contains(next))
          onClose()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          anchor?.focus({ preventScroll: true })
          onClose()
          return
        }
        if (role === 'menu' && event.key === 'Tab') {
          // Starting from the trigger lets the browser choose the next/previous outside control.
          anchor?.focus({ preventScroll: true })
          onClose()
          return
        }
        if (role !== 'menu' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        const items = [...event.currentTarget.querySelectorAll<HTMLElement>(menuItems)]
        if (!items.length) return
        event.preventDefault()
        event.stopPropagation()
        const current = items.indexOf(document.activeElement as HTMLElement)
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
        items[next]?.focus()
      }}
    >
      {children}
    </div>
  )
}

export function AnchoredMenu(props: AnchoredProps) {
  return <AnchoredPopover {...props} role="menu" />
}
