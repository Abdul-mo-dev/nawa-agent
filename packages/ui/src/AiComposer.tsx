// Modified for Nawa: remove hosted-service integrations.
import React, { useEffect, useRef } from 'react'
import { IconArrowUp, IconSend, IconStop } from './icons'
import { useAiPanelPrefs } from './ai-panel-prefs-store'

// Keep in sync with the CSS `max-height` on `.ai-input-box textarea` (7 lines à 24px)
const MAX_TEXTAREA_HEIGHT = 168

/** Keep the model visible while optional context and task controls share the remaining space. */
export function ChatComposerToolbar({
  children,
  trailingControl,
}: {
  children: React.ReactNode
  trailingControl?: React.ReactNode
}) {
  return (
    <div className={`nawa-composer-toolbar${trailingControl ? ' has-trailing-control' : ''}`}>
      {trailingControl ? <div className="nawa-composer-toolbar-main">{children}</div> : children}
      {trailingControl && <div className="nawa-composer-toolbar-trailing">{trailingControl}</div>}
    </div>
  )
}

/**
 * The AI panel input box shared by docs and sheets: auto-growing textarea
 * (Enter sends, Shift+Enter newline, Esc stops) plus a footer with optional
 * app-specific controls, a shortcut hint, and the send/stop button.
 * Renders the `.ai-input-box` class family; each app themes it in its own CSS.
 * While busy, Enter queues the draft instead (see useChatRunQueue).
 */
export function AiComposer({
  value,
  busy,
  placeholder,
  hintIdle,
  hintBusy,
  hintIdleTitle,
  sendLabel,
  stopLabel,
  ariaLabel,
  header,
  queueStrip,
  footerStart,
  layout = 'stacked',
  leadingControl,
  iconOnly = false,
  sendDisabled = false,
  readOnly = false,
  sendIconEnabled,
  sendIconDisabled,
  stopIcon,
  textareaRef,
  textareaData,
  onChange,
  onSend,
  onQueue,
  queuePlaceholder,
  onStop,
  onPasteFiles,
  onPasteText,
}: {
  readonly value: string
  readonly busy: boolean
  readonly placeholder: string
  readonly hintIdle: string
  readonly hintBusy: string
  readonly hintIdleTitle?: string | undefined
  readonly sendLabel: string
  readonly stopLabel: string
  readonly ariaLabel?: string | undefined

  readonly header?: React.ReactNode
  /** queued-messages strip, rendered above the header while replies run */
  readonly queueStrip?: React.ReactNode
  /** extra controls at the left of the footer (attach button, toggles, …) */
  readonly footerStart?: React.ReactNode
  readonly layout?: 'stacked' | 'inline'
  readonly leadingControl?: React.ReactNode

  readonly iconOnly?: boolean | undefined
  /** Keep the draft editable when the host has a recoverable send prerequisite. */
  readonly sendDisabled?: boolean | undefined
  /** Preserve other composer controls while its durable draft is loading. */
  readonly readOnly?: boolean | undefined
  /** Custom art for the icon-only send button; defaults to the shared upward arrow. */
  readonly sendIconEnabled?: React.ReactNode
  readonly sendIconDisabled?: React.ReactNode
  /** custom art for the icon-only stop button while busy; falls back to IconStop */
  readonly stopIcon?: React.ReactNode
  /** pass a ref to focus the textarea from outside */
  readonly textareaRef?: React.RefObject<HTMLTextAreaElement | null> | undefined
  /** Host integration markers; keyboard, value, and accessibility remain owned by the composer. */
  readonly textareaData?: Readonly<Record<`data-${string}`, string | number | boolean | undefined>>
  readonly onChange: (next: string) => void
  readonly onSend: () => void
  /** while busy, Enter queues the draft instead of sending (MiniMax-style queue) */
  readonly onQueue?: (() => void) | undefined
  /** placeholder shown while busy and queueing is available, naming the Enter/Esc swap */
  readonly queuePlaceholder?: string | undefined
  readonly onStop: () => void
  /** clipboard files pasted into the textarea (screenshots, copied files); text paste stays native */
  readonly onPasteFiles?: ((files: File[]) => void) | undefined
  /** first look at pasted text; return true to consume it (e.g. a base64 image turned into an attachment) */
  readonly onPasteText?: ((text: string) => boolean) | undefined
}): React.JSX.Element {
  const innerRef = useRef<HTMLTextAreaElement | null>(null)
  const ref = textareaRef ?? innerRef
  const canSend = value.trim().length > 0 && !busy && !sendDisabled && !readOnly
  const canQueue = value.trim().length > 0 && busy && !sendDisabled && !readOnly && !!onQueue
  const { spellcheck } = useAiPanelPrefs()

  // auto-grow up to ~6 lines; empty clears the inline height outright so the
  // CSS min-height governs (a hidden-at-measure pass can leave a stale value).
  useEffect(() => {
    const ta = ref.current
    if (!ta) return
    const grow = () => {
      if (value === '') {
        ta.style.height = ''
        return
      }
      if (!ta.clientWidth) return
      ta.style.height = 'auto'
      ta.style.height = `${Math.min(ta.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`
    }
    grow()
    if (typeof ResizeObserver === 'undefined') return
    let width = ta.clientWidth
    const observer = new ResizeObserver(() => {
      if (ta.clientWidth === width) return
      width = ta.clientWidth
      grow()
    })
    observer.observe(ta)
    return () => observer.disconnect()
  }, [value, ref])

  return (
    <div className={`ai-input-box${layout === 'inline' ? ' ai-input-inline' : ''}`}>
      {(queueStrip || header) && (
        <div className="ai-composer-context">
          {queueStrip}
          {header}
        </div>
      )}
      {leadingControl}
      <textarea
        {...textareaData}
        readOnly={readOnly}
        ref={ref}
        value={value}
        placeholder={busy && onQueue && queuePlaceholder ? queuePlaceholder : placeholder}
        aria-label={ariaLabel}
        rows={1}
        dir="auto"
        spellCheck={spellcheck}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            if (canSend) onSend()
            else if (canQueue) onQueue?.()
          } else if (e.key === 'Escape' && busy && !e.nativeEvent.isComposing) {
            e.preventDefault()
            onStop()
          }
        }}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files)
          if (files.length > 0) {
            if (!onPasteFiles) return
            e.preventDefault()
            onPasteFiles(files)
            return
          }
          const text = e.clipboardData.getData('text/plain')
          if (text && onPasteText?.(text)) e.preventDefault()
        }}
      />
      <div className="ai-input-footer">
        {footerStart}
        {!iconOnly && (
          <span className="ai-input-hint" title={busy ? undefined : hintIdleTitle}>
            {busy ? hintBusy : hintIdle}
          </span>
        )}
        {busy ? (
          <button
            type="button"
            className="ai-send-btn ai-stop-btn"
            onClick={onStop}
            title={stopLabel}
            aria-label={stopLabel}
          >
            {iconOnly ? (stopIcon ?? <IconStop size={16} />) : <IconStop size={16} />}
            {!iconOnly && stopLabel}
          </button>
        ) : (
          <button
            type="button"
            className="ai-send-btn"
            onClick={onSend}
            disabled={!canSend}
            title={sendLabel}
            aria-label={sendLabel}
          >
            {iconOnly ? (
              ((canSend ? sendIconEnabled : (sendIconDisabled ?? sendIconEnabled)) ?? (
                <IconArrowUp size={20} />
              ))
            ) : (
              <IconSend size={16} />
            )}
            {!iconOnly && sendLabel}
          </button>
        )}
      </div>
    </div>
  )
}
