import { useDiagnosticsDialog } from './ChatDiagnostics'
import { FluentIcon } from './fluent-icons'
import { useId, useRef, useState, type ReactNode } from 'react'
import { htmlDir, type Lang } from '@nawa/i18n'
import { AnchoredMenu } from './AnchoredMenu'
import './chat-panel.css'

export function ChatOptionsMenu({
  lang,
  className = 'ai-header-btn',
  children,
}: {
  lang: Lang
  className?: string
  children: ReactNode | ((close: () => void) => ReactNode)
}) {
  const diagnostics = useDiagnosticsDialog(lang)
  const trigger = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const label =
    lang === 'ar'
      ? 'المزيد من خيارات المحادثة'
      : lang === 'ja'
        ? 'チャットのその他のオプション'
        : 'More chat options'
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`${className} nawa-chat-options-button`}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <FluentIcon name="MoreHorizontal" size={18} />
      </button>
      {open && (
        <AnchoredMenu
          id={menuId}
          open={open}
          anchor={trigger.current}
          label={label}
          className="nawa-chat-options-menu"
          onClose={close}
        >
          <div
            role="none"
            dir={htmlDir(lang)}
            className="nawa-chat-menu-items"
            onClick={(event) => {
              const target = event.target as Element
              if (
                event.currentTarget.contains(target) &&
                target.closest(
                  'button[role="menuitem"]:not([aria-expanded]),button[role="menuitemradio"]',
                )
              )
                close()
            }}
          >
            {typeof children === 'function' ? children(close) : children}
            {diagnostics.item}
          </div>
        </AnchoredMenu>
      )}
      {diagnostics.dialog}
    </>
  )
}

export function ChatMenuSection({
  label,
  children,
  disabled,
}: {
  label: string
  children: ReactNode
  disabled?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  return (
    <>
      <button
        type="button"
        role="menuitem"
        disabled={disabled}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <FluentIcon name={expanded ? 'ChevronUp' : 'ChevronDown'} size={16} />
        {label}
      </button>
      {expanded && (
        <div role="group" aria-label={label} className="chat-option-section">
          {children}
        </div>
      )}
    </>
  )
}
