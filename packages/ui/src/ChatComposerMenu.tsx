import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { htmlDir, type Lang } from '@nawa/i18n'
import { AnchoredPopover } from './AnchoredMenu'
import './source-status.css'

/** Shared upward-opening menus immediately above the chat composer. */
export function ChatComposerMenu({
  lang,
  label,
  summary = label,
  description = summary,
  compactSummary,
  icon,
  children,
  className = '',
  buttonClassName = '',
  panelClassName = '',
  disabled = false,
  role = 'region',
  onOpen,
}: {
  lang: Lang
  label: string
  summary?: string
  compactSummary?: string | undefined
  /** Full context for truncated or deliberately compact button summaries. */
  description?: string
  icon: ReactNode
  children: ReactNode | ((close: () => void) => ReactNode)
  className?: string
  buttonClassName?: string
  panelClassName?: string
  disabled?: boolean
  role?: 'region' | 'menu'
  onOpen?: (() => void) | undefined
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])
  return (
    <div className={`chat-source-status chat-composer-menu ${className}`} dir={htmlDir(lang)}>
      <button
        ref={trigger}
        type="button"
        className={`chat-composer-menu-button ${buttonClassName}`}
        aria-label={label}
        aria-description={description === label ? undefined : description}
        title={description === label ? label : `${label}: ${description}`}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-haspopup={role === 'menu' ? 'menu' : undefined}
        disabled={disabled}
        onClick={() => {
          if (!open) onOpen?.()
          setOpen((value) => !value)
        }}
      >
        {icon}
        <span className="chat-menu-summary">{summary}</span>
        {compactSummary && (
          <span className="chat-menu-count" aria-hidden="true">
            {compactSummary}
          </span>
        )}
        <svg
          width="12"
          height="12"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path d="m4 10 4-4 4 4" />
        </svg>
      </button>
      <AnchoredPopover
        id={menuId}
        open={open}
        anchor={trigger.current}
        role={role}
        label={label}
        className={`chat-composer-menu-panel ${panelClassName}`}
        placement="above"
        heightLimit={(height) => Math.min(height - 16, 360)}
        onClose={close}
      >
        <div dir={htmlDir(lang)}>{typeof children === 'function' ? children(close) : children}</div>
      </AnchoredPopover>
    </div>
  )
}
