import {
  useCallback,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
  type RefObject,
  type SetStateAction,
  type UIEventHandler,
} from 'react'
import { createPortal } from 'react-dom'
import {
  AiComposer,
  ChatComposerToolbar,
  ChatModelPicker,
  ChatPanelHeader,
  CHAT_LABELS,
} from '@nawa/ui'
import { useI18n } from '../locale'
import { useSidebarText } from '../explorer/sidebar-i18n'
import { ChatHeaderTarget } from '../explorer/chat-header'
import { Icon } from '../explorer/Icons'
import { ChatResourceMenu } from './ChatResources'
import { EmptySpacePattern, PatternBlankSpace } from '../appearance/EmptySpacePattern'
import './conversation-layout.css'

/** The navigation rail controls shell history; standalone chats keep their local popup. */
export function useChatHistoryState(active = true) {
  const target = useContext(ChatHeaderTarget)
  const [localOpen, setLocalOpen] = useState(false)
  const controlled = target?.historyOpen !== undefined
  const onOpenChange = target?.onHistoryOpenChange
  const open = active && (controlled ? target?.historyOpen === true : localOpen)
  const setOpen = useCallback(
    (next: SetStateAction<boolean>) => {
      if (controlled) {
        // A hidden runtime must not dismiss the shared history owned by the shell.
        if (active) onOpenChange?.(typeof next === 'function' ? next(open) : next)
      } else setLocalOpen(next)
    },
    [active, controlled, onOpenChange, open],
  )
  useEffect(() => {
    if (!active || controlled) return
    onOpenChange?.(localOpen)
    return () => onOpenChange?.(false)
  }, [active, controlled, localOpen, onOpenChange])
  return [open, setOpen] as const
}

/** Presentation only. Runtime adapters retain ownership of execution, storage and permissions. */
export function UniversalChatPanel({
  label,
  displayTitle,
  runtime,
  empty = false,
  patterns = true,
  headingRef,
  newChat,
  versions,
  history,
  options,
  onHide,
  before,
  scrollRef,
  contentRef,
  onScroll,
  scrollControl,
  children,
  footer,
}: {
  label: string
  displayTitle?: string
  runtime?: 'agent' | 'workspace'
  empty?: boolean
  patterns?: boolean
  headingRef?: Ref<HTMLHeadingElement>
  newChat?: ReactNode
  versions?: ReactNode
  history?: ReactNode
  options?: ReactNode
  onHide?: () => void
  before?: ReactNode
  scrollRef?: Ref<HTMLDivElement>
  contentRef?: Ref<HTMLDivElement>
  onScroll?: UIEventHandler<HTMLDivElement>
  scrollControl?: ReactNode
  children?: ReactNode
  footer: ReactNode
}) {
  const { lang } = useI18n()
  const { s } = useSidebarText()
  const target = useContext(ChatHeaderTarget)
  return (
    <section
      className={`ws-chat workspace-chat-main nawa-chat-panel nawa-conversation-surface${runtime === 'agent' ? ' pi-chat' : ''}`}
      aria-label={label}
      data-runtime={runtime ?? 'workspace'}
      data-empty={empty}
    >
      {headingRef && (
        <h2 ref={headingRef} tabIndex={-1} className="ex-sr-only">
          {label}
        </h2>
      )}
      {target ? (
        <>
          {target.active !== false && (
            <>
              {target.title &&
                displayTitle &&
                createPortal(
                  <span className="nawa-chat-title-value" dir="auto" title={displayTitle}>
                    {displayTitle}
                  </span>,
                  target.title,
                )}
              {createPortal(newChat, target.newChat)}
              {target.versions && createPortal(versions, target.versions)}
              {createPortal(options, target.options)}
            </>
          )}
          {(target.sharedHistory === 'owner' ||
            (target.active !== false && target.sharedHistory !== 'consumer')) &&
            createPortal(history, target.history)}
        </>
      ) : (
        <ChatPanelHeader
          lang={lang}
          leadingControl={
            <>
              <span className="nawa-chat-title" dir="auto">
                {displayTitle || label}
              </span>
              {versions}
            </>
          }
          newChatControl={newChat}
          onCollapse={onHide}
          collapseLabel={s('Hide chat')}
        >
          {history}
          {options}
        </ChatPanelHeader>
      )}
      {before}
      <div
        className="ws-chat-scroll nawa-pattern-surface nawa-chat-pattern-scroll"
        ref={scrollRef}
        onScroll={onScroll}
      >
        {patterns && <EmptySpacePattern placement="chat" active={empty} />}
        <div
          ref={contentRef}
          className="ws-chat-log nawa-chat-pattern-log"
          role="log"
          aria-live="polite"
          aria-label={label}
        >
          {children}
          {patterns && !empty && <PatternBlankSpace placement="chat" />}
        </div>
      </div>
      {scrollControl && <div className="nawa-chat-scroll-control">{scrollControl}</div>}
      <footer className="ws-chat-footer">
        <div className="nawa-conversation-footer-content">{footer}</div>
      </footer>
    </section>
  )
}

export function ChatHistoryControl({
  anchorRef,
  open,
  onToggle,
  children,
  status,
  disabled,
}: {
  anchorRef: RefObject<HTMLDivElement | null>
  open: boolean
  onToggle(): void
  children?: ReactNode
  status?: string
  disabled?: boolean
}) {
  const { lang } = useI18n()
  const label = CHAT_LABELS[lang].history
  const target = useContext(ChatHeaderTarget)
  const sidebar = target?.historyPlacement === 'sidebar'
  const controlled = target?.historyOpen !== undefined
  return (
    <div className="nawa-directory-history-anchor" ref={anchorRef}>
      {!controlled && (
        <button
          type="button"
          className={sidebar ? 'nawa-chat-history ex-nav-item' : 'nawa-chat-history ex-tool'}
          aria-label={label}
          title={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={onToggle}
          disabled={disabled}
        >
          <Icon name="recent" size={16} />
          {sidebar && <span className="ex-nav-label">{label}</span>}
        </button>
      )}
      {children}
      {status && (
        <span role="status" className="ex-sr-only">
          {status}
        </span>
      )}
    </div>
  )
}

export function UniversalChatComposer({
  resources,
  composer,
  disabled,
  onSelectFiles,
  onAddFolder,
  notice,
  resourceKey,
  labels,
  extraControls,
  attachments,
}: {
  resources: Omit<ComponentProps<typeof ChatResourceMenu>, 'onSelectFiles' | 'onAddFolder'> & {
    model: ComponentProps<typeof ChatModelPicker>
    sourceOverride?: ReactNode
  }
  composer: Omit<
    ComponentProps<typeof AiComposer>,
    | 'layout'
    | 'leadingControl'
    | 'footerStart'
    | 'iconOnly'
    | 'sendIconEnabled'
    | 'placeholder'
    | 'ariaLabel'
    | 'hintIdle'
    | 'hintBusy'
    | 'sendLabel'
    | 'stopLabel'
  >
  disabled?: boolean
  onSelectFiles?: () => void
  onAddFolder?: () => void
  notice?: ReactNode
  resourceKey?: string
  labels?: { send: string; stop: string }
  extraControls?: ReactNode
  attachments?: ReactNode
}) {
  const { s } = useSidebarText()
  return (
    <fieldset className="ws-chat-composer" disabled={disabled}>
      <ChatComposerToolbar
        trailingControl={
          <div className="nawa-composer-model">
            <ChatModelPicker {...resources.model} />
          </div>
        }
      >
        {resources.sourceOverride}
        {(!resources.sourceOverride || onSelectFiles || onAddFolder) && (
          <ChatResourceMenu
            key={resourceKey}
            selection={resources.selection}
            disabled={resources.disabled}
            contextActions={resources.contextActions}
            contextNotice={resources.contextNotice}
            onSelectFiles={onSelectFiles}
            onAddFolder={onAddFolder}
          />
        )}
        {extraControls}
      </ChatComposerToolbar>
      {notice}
      {attachments}
      <AiComposer
        {...composer}
        layout="inline"
        iconOnly
        sendIconEnabled={<Icon name="up" size={20} />}
        placeholder={s('Message Nawa')}
        ariaLabel={s('Message Nawa')}
        hintIdle={s('Enter to send')}
        hintBusy={s('Esc to stop')}
        sendLabel={labels?.send ?? s('Send')}
        stopLabel={labels?.stop ?? s('Stop')}
      />
    </fieldset>
  )
}

export function ChatEmpty({
  children,
  onSelectFiles,
}: {
  children?: ReactNode
  onSelectFiles?: (() => void) | undefined
}) {
  const { s } = useSidebarText()
  return (
    <div className="ws-chat-empty">
      <h2>{s('Ask Nawa')}</h2>
      <p>{children ?? s('Choose files from the Files panel, then ask a question.')}</p>
      {onSelectFiles && (
        <button type="button" className="ws-chat-choose-files" onClick={onSelectFiles}>
          <Icon name="folder" size={16} />
          {s('Choose files in workspace')}
        </button>
      )}
    </div>
  )
}
