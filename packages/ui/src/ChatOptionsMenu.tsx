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
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.5" />
          <circle cx="12" cy="12" r="1.5" />
          <circle cx="19" cy="12" r="1.5" />
        </svg>
      </button>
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
            if (event.currentTarget.contains(target) && target.closest('button[role="menuitem"]'))
              close()
          }}
        >
          {typeof children === 'function' ? children(close) : children}
        </div>
      </AnchoredMenu>
    </>
  )
}
