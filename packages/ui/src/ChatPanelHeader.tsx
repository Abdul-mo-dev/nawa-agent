import { FluentIcon } from './fluent-icons'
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
      <FluentIcon name="ChatAdd" size={16} />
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
  controls,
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
  /** Composer-level controls placed to the left of the new-chat action. */
  controls?: ReactNode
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
        {controls && <div className="nawa-chat-header-controls">{controls}</div>}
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
            <FluentIcon name="PanelLeftContract" size={16} />
          </button>
        )}
      </div>
    </header>
  )
}
