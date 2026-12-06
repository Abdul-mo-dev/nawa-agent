import {
  useContext,
  type ComponentProps,
  type ReactNode,
  type Ref,
  type RefObject,
  type UIEventHandler,
} from 'react'
import { createPortal } from 'react-dom'
import { AiComposer, ChatPanelHeader, CHAT_LABELS } from '@nawa/ui'
import { useI18n } from '../locale'
import { useSidebarText } from '../explorer/sidebar-i18n'
import { ChatHeaderTarget } from '../explorer/chat-header'
import { ChatModeSelector } from '../explorer/chat-mode'
import { Icon } from '../explorer/Icons'
import { ChatResourceRow, ChatResourceMenu } from './ChatResources'
import { EmptySpacePattern, PatternBlankSpace } from '../appearance/EmptySpacePattern'

/** Presentation only. Runtime adapters retain ownership of execution, storage and permissions. */
export function UniversalChatPanel({
  label,
  runtime,
  empty = false,
  patterns = true,
  headingRef,
  newChat,
  history,
  options,
  onHide,
  before,
  scrollRef,
  contentRef,
  onScroll,
  scrollControl,
  transcriptNotice,
  children,
  footer,
}: {
  label: string
  runtime?: 'agent' | 'workspace'
  empty?: boolean
  patterns?: boolean
  headingRef?: Ref<HTMLHeadingElement>
  newChat?: ReactNode
  history?: ReactNode
  options?: ReactNode
  onHide?: () => void
  before?: ReactNode
  scrollRef?: Ref<HTMLDivElement>
  contentRef?: Ref<HTMLDivElement>
  onScroll?: UIEventHandler<HTMLDivElement>
  scrollControl?: ReactNode
  transcriptNotice?: ReactNode
  children?: ReactNode
  footer: ReactNode
}) {
  const { lang } = useI18n()
  const { s } = useSidebarText()
  const target = useContext(ChatHeaderTarget)
  return (
    <section
      className={`ws-chat workspace-chat-main nawa-chat-panel${runtime === 'agent' ? ' pi-chat' : ''}`}
      aria-label={label}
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
              {createPortal(newChat, target.newChat)}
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
          leadingControl={newChat}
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
        {transcriptNotice}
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
      <footer className="ws-chat-footer">{footer}</footer>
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
  const sidebar = useContext(ChatHeaderTarget)?.historyPlacement === 'sidebar'
  return (
    <div className="nawa-directory-history-anchor" ref={anchorRef}>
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
  resources: ComponentProps<typeof ChatResourceRow>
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
      <ChatResourceRow key={resourceKey} {...resources} />
      {extraControls && <div className="nawa-composer-extra-controls">{extraControls}</div>}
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
        leadingControl={
          <ChatResourceMenu
            selection={resources.selection}
            onSelectFiles={onSelectFiles}
            onAddFolder={onAddFolder}
          />
        }
        footerStart={
          <div className="nawa-composer-controls">
            <ChatModeSelector />
          </div>
        }
      />
    </fieldset>
  )
}

export function ChatEmpty({ children }: { children?: ReactNode }) {
  const { s } = useSidebarText()
  return (
    <div className="ws-chat-empty">
      <h2>{s('Ask Nawa')}</h2>
      <p>{children ?? s('Select files in the main panel, then ask a question.')}</p>
    </div>
  )
}
