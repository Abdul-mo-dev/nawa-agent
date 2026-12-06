import { useRef, useState, type ReactNode } from 'react'
import { htmlDir, type Lang } from '@nawa/i18n'
import { AnchoredPopover } from './AnchoredMenu'
import './source-status.css'

/** Shared upward-opening menus immediately above the chat composer. */
export function ChatComposerMenu({
  lang,
  label,
  summary = label,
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
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    <div className={`chat-source-status chat-composer-menu ${className}`} dir={htmlDir(lang)}>
      <button
        ref={trigger}
        type="button"
        className={`chat-composer-menu-button ${buttonClassName}`}
        aria-label={label}
        aria-description={summary === label ? undefined : summary}
        title={summary === label ? label : `${label}: ${summary}`}
        aria-expanded={open}
        aria-haspopup={role === 'menu' ? 'menu' : undefined}
        disabled={disabled}
        onClick={() => {
          if (!open) onOpen?.()
          setOpen((value) => !value)
        }}
      >
        {icon}
        <span>{summary}</span>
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
