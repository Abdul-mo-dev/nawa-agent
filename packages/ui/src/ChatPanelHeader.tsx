// Modified for Nawa: product branding and upgrade compatibility.
import type { ReactNode } from 'react'
import { htmlDir, type Lang } from '@nawa/i18n'
import { CHAT_LABELS } from './ChatMessageActions'
import { ChatOptionsMenu } from './ChatOptionsMenu'
import './chat-panel.css'

export function ChatNewButton({
  lang,
  onClick,
  disabled,
  label: customLabel,
}: {
  lang: Lang
  onClick(): void
  disabled?: boolean | undefined
  label?: string
}) {
  const label = customLabel ?? CHAT_LABELS[lang].newChat
  return (
    <button
      type="button"
      className="ai-header-btn nawa-chat-new"
      aria-label={label}
      data-tip={label}
      disabled={disabled}
      onClick={onClick}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M7 2.5H3A1.5 1.5 0 0 0 1.5 4v7A1.5 1.5 0 0 0 3 12.5h2V15l3-2.5h4a1.5 1.5 0 0 0 1.5-1.5V8" />
        <path d="M11.5 1.5v5M9 4h5" />
      </svg>
    </button>
  )
}

export function ChatPanelHeader({
  lang,
  brand,
  leadingControl,
  onNewChat,
  disabled,
  newChatControl,
  onCollapse,
  collapseLabel,
  options,
  children,
  className = '',
}: {
  lang: Lang
  brand?: ReactNode
  /** Replaces the brand area when the host uses a conversation-first header. */
  leadingControl?: ReactNode
  onNewChat?: (() => void) | undefined
  disabled?: boolean | undefined
  newChatControl?: ReactNode
  onCollapse?: (() => void) | undefined
  collapseLabel?: string | undefined
  /** Secondary actions live behind the same options control as workspace chat. */
  options?: ReactNode
  children?: ReactNode
  className?: string | undefined
}) {
  return (
    <header className={`ai-panel-header nawa-chat-header ${className}`} dir={htmlDir(lang)}>
      {leadingControl ?? (
        <span className="ai-panel-title nawa-chat-brand" dir="ltr">
          {brand}
          <span>Nawa</span>
        </span>
      )}
      <div className="ai-panel-header-actions nawa-chat-header-actions">
        {newChatControl ??
          (onNewChat && <ChatNewButton lang={lang} onClick={onNewChat} disabled={disabled} />)}
        {children}
        {options && <ChatOptionsMenu lang={lang}>{options}</ChatOptionsMenu>}
        {onCollapse && (
          <button
            type="button"
            className="ai-header-btn ai-panel-collapse"
            aria-label={collapseLabel}
            data-tip={collapseLabel}
            onClick={onCollapse}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="1.5" y="2.5" width="13" height="11" rx="1" />
              <path d="M5 2.5v11M11 5.5 8.5 8 11 10.5" />
            </svg>
          </button>
        )}
      </div>
    </header>
  )
}
