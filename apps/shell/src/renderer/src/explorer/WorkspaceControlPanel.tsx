// Modified for Nawa: product branding and upgrade compatibility.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { AiPanelSideButton, ChatPanelHeader } from '@nawa/ui'
import { useI18n } from '../locale'
import {
  PanelActivityContext,
  PanelVisibility,
  mostImportantActivity,
  type PanelActivity,
} from './panel-state'
import { useSidebarText } from './sidebar-i18n'
import { Icon } from './Icons'
import { ChatHeaderTarget } from './chat-header'
import { IndexSelectedButton, type SelectedFileActions } from './IndexSelectedButton'
import { generalAgentLabels } from '../general-agent/labels'
import { ChatModeContext, type ChatMode } from './chat-mode'
import './workspace-control-panel.css'

interface Props {
  presentation?: 'main' | 'inspector'
  mode?: ChatMode
  onModeChange?(mode: ChatMode): void
  agent?: ReactNode
  historyTarget?: HTMLElement | null
  historyPanel?: HTMLElement | null
  historyAnchor?: RefObject<HTMLElement | null>
  historyOpen?: boolean
  onShowChat?(): void
  onHistoryOpenChange?(open: boolean): void
  visible?: boolean
  drawer?: boolean
  settingsOpen?: boolean
  onActivity?(activity: PanelActivity | undefined): void
  closeLabel: string
  folder: string | null
  selectedFiles?: string[]
  indexTarget?: HTMLElement | null
  filesVisible?: boolean
  fileActionsRef?: Ref<SelectedFileActions>
  onIndexBusyChange?(busy: boolean): void
  onFileOverlayChange?(open: boolean): void
  assistant: ReactNode
  onOpenSettings(): void
  onClose(): void
}

export function WorkspaceControlPanel(props: Props) {
  const { s, dir } = useSidebarText()
  const { lang } = useI18n()
  const visible = props.visible !== false
  const primary = props.presentation === 'main'
  const labels = generalAgentLabels(lang)
  const mode = props.mode ?? 'workspace'
  const [expanded, setExpanded] = useState(false)
  const [newChatTarget, setNewChatTarget] = useState<HTMLDivElement | null>(null)
  const [titleTarget, setTitleTarget] = useState<HTMLSpanElement | null>(null)
  const [optionsTarget, setOptionsTarget] = useState<HTMLDivElement | null>(null)
  const [historyTarget, setHistoryTarget] = useState<HTMLDivElement | null>(null)
  const historyHost = props.historyTarget ?? historyTarget
  const [historyRequest, setHistoryRequest] = useState(0)
  const openSharedHistory = useCallback(() => setHistoryRequest((value) => value + 1), [])
  const prepareHistory = useCallback(() => {
    setExpanded(false)
    if (props.drawer) close.current()
  }, [props.drawer])
  const onOpenSettings = props.onOpenSettings
  const panelActions = useCallback(
    (onDone: () => void) =>
      primary ? null : (
        <>
          <button
            type="button"
            role="menuitem"
            className="set-btn nawa-workspace-settings"
            onClick={() => {
              onDone()
              onOpenSettings()
            }}
          >
            <Icon name="settings" size={16} />
            {s('Knowledge settings')}
          </button>
          <AiPanelSideButton
            menuItem
            lang={lang}
            onMove={(side) => {
              onDone()
              return window.aiOffice.setAiPanelPrefs({ side })
            }}
          />
        </>
      ),
    [lang, onOpenSettings, s, primary],
  )
  const headerTarget = useMemo(
    () =>
      newChatTarget && historyHost && optionsTarget
        ? {
            title: titleTarget,
            newChat: newChatTarget,
            history: historyHost,
            options: optionsTarget,
            panelActions,
            historyPlacement:
              props.historyTarget || props.historyAnchor
                ? ('sidebar' as const)
                : ('below' as const),
            onShowChat: props.onShowChat,
            onHistoryOpenChange: props.onHistoryOpenChange,
            onPrepareHistory: prepareHistory,
            onOpenSharedHistory: openSharedHistory,
            historyRequest,
            historyPanel: props.historyPanel,
            historyAnchor: props.historyAnchor,
            historyOpen: props.historyOpen,
          }
        : null,
    [
      titleTarget,
      newChatTarget,
      historyHost,
      optionsTarget,
      panelActions,
      props.historyTarget,
      props.onShowChat,
      props.onHistoryOpenChange,
      prepareHistory,
      openSharedHistory,
      historyRequest,
      props.historyPanel,
      props.historyAnchor,
      props.historyOpen,
    ],
  )
  const drawer = !primary && (!!props.drawer || expanded)
  const [activities, setActivities] = useState<Record<string, PanelActivity>>({})
  const publish = useCallback((_tab: unknown, source: string, activity: PanelActivity | null) => {
    setActivities((previous) => {
      if (!activity) {
        if (!previous[source]) return previous
        const next = { ...previous }
        delete next[source]
        return next
      }
      if (previous[source]?.kind === activity.kind && previous[source]?.text === activity.text)
        return previous
      return { ...previous, [source]: activity }
    })
  }, [])
  const overall = mostImportantActivity(Object.values(activities)),
    onActivity = props.onActivity
  useEffect(() => {
    onActivity?.(overall)
  }, [overall, onActivity])
  const pane = useRef<HTMLElement>(null)
  const close = useRef(props.onClose)
  close.current = props.onClose
  useEffect(() => {
    if (!visible || !drawer || props.settingsOpen) return
    const element = pane.current!
    const previous = document.activeElement as HTMLElement | null
    const surrounding = [
      ...(element.parentElement?.children ?? []),
      ...(element.parentElement?.parentElement?.children ?? []),
    ].filter(
      (node): node is HTMLElement =>
        node instanceof HTMLElement &&
        node !== element &&
        !node.contains(element) &&
        !node.classList.contains('nawa-panel-backdrop') &&
        !node.classList.contains('set-overlay'),
    )
    const inert = surrounding.map((node) => [node, node.inert] as const)
    inert.forEach(([node]) => {
      node.inert = true
    })
    if (!document.querySelector('.set-overlay, dialog[open]'))
      element
        .querySelector<HTMLElement>('.nawa-chat-mode, .nawa-chat-new, .ai-panel-collapse')
        ?.focus()
    const keyboard = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open], .set-overlay')) return
      if (event.defaultPrevented) return
      if (event.key === 'Escape') {
        // A nested popup handles its own Escape before the drawer is dismissed.
        if (event.target instanceof Element && event.target.closest('[role="menu"], [popover]'))
          return
        event.preventDefault()
        close.current()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = [
        ...element.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]',
        ),
      ].filter((node) => node.tabIndex >= 0 && node.getClientRects().length > 0)
      const first = focusable[0],
        last = focusable.at(-1)
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
    element.addEventListener('keydown', keyboard)
    return () => {
      element.removeEventListener('keydown', keyboard)
      inert.forEach(([node, value]) => {
        node.inert = value
      })
      if (previous?.isConnected) previous.focus()
    }
  }, [visible, drawer, props.settingsOpen])
  const index = (
    <div className="nawa-workspace-index">
      <PanelVisibility.Provider value={props.filesVisible ?? visible}>
        <IndexSelectedButton
          folder={props.folder}
          selectedFiles={props.selectedFiles ?? []}
          onOpenSettings={props.onOpenSettings}
          actionsRef={props.fileActionsRef}
          onBusyChange={props.onIndexBusyChange}
          onDetailsOpenChange={props.onFileOverlayChange}
        />
      </PanelVisibility.Provider>
    </div>
  )
  return (
    <PanelActivityContext.Provider value={publish}>
      {visible && drawer && (
        <div className="nawa-panel-backdrop" onClick={props.onClose} aria-hidden="true" />
      )}
      <aside
        ref={pane}
        hidden={!visible}
        dir={dir}
        className={`ex-inspector nawa-workspace-control-panel nawa-panel-theme${primary ? ' nawa-main-chat' : ''}${drawer ? ' is-drawer' : ''}${!primary && expanded ? ' is-expanded' : ''}`}
        role={drawer ? 'dialog' : undefined}
        aria-modal={drawer && visible ? true : undefined}
        aria-label={s('Chat')}
      >
        <ChatPanelHeader
          lang={lang}
          className="nawa-workspace-chat-header"
          leadingControl={
            <>
              <span ref={setTitleTarget} className="nawa-workspace-chat-title">
                <Icon name={mode === 'agent' ? 'sparkles' : 'folder'} size={17} />
                <span className="nawa-chat-title-fallback">
                  {primary ? s('New chat') : mode === 'agent' ? labels.agent : labels.workspace}
                </span>
              </span>
              {!primary && <div ref={setNewChatTarget} className="nawa-workspace-chat-actions" />}
            </>
          }
          newChatControl={
            primary ? (
              <div ref={setNewChatTarget} className="nawa-workspace-chat-actions" />
            ) : undefined
          }
          onCollapse={primary ? undefined : props.onClose}
          collapseLabel={props.closeLabel}
        >
          <div
            ref={setHistoryTarget}
            className="nawa-workspace-history"
            hidden={primary || !!props.historyTarget}
          />
          {props.indexTarget === undefined
            ? index
            : props.indexTarget && createPortal(index, props.indexTarget)}
          {!primary && (
            <button
              type="button"
              className="ai-header-btn nawa-workspace-expand"
              aria-label={s(expanded ? 'Dock panel' : 'Expand panel')}
              title={s(expanded ? 'Dock panel' : 'Expand panel')}
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
            >
              <Icon name={expanded ? 'restore' : 'expand'} size={16} />
            </button>
          )}
          <div ref={setOptionsTarget} className="nawa-workspace-chat-options" />
        </ChatPanelHeader>
        <div className="nawa-workspace-body">
          <ChatModeContext.Provider
            value={props.onModeChange ? { mode, onChange: props.onModeChange } : null}
          >
            <section
              className="nawa-workspace-panel is-ai"
              aria-label={labels.workspace}
              hidden={mode !== 'workspace'}
            >
              <ChatHeaderTarget.Provider
                value={
                  headerTarget && {
                    ...headerTarget,
                    active: mode === 'workspace',
                    sharedHistory:
                      props.historyTarget || props.historyPanel || primary ? 'owner' : undefined,
                  }
                }
              >
                <PanelVisibility.Provider value={visible && mode === 'workspace'}>
                  {props.assistant}
                </PanelVisibility.Provider>
              </ChatHeaderTarget.Provider>
            </section>
            {props.agent && (
              <section
                className="nawa-workspace-panel is-ai"
                data-testid="shell-agent"
                aria-label={labels.agent}
                hidden={mode !== 'agent'}
              >
                <ChatHeaderTarget.Provider
                  value={
                    headerTarget && {
                      ...headerTarget,
                      active: mode === 'agent',
                      sharedHistory:
                        props.historyTarget || props.historyPanel || primary
                          ? 'consumer'
                          : undefined,
                    }
                  }
                >
                  <PanelVisibility.Provider value={visible && mode === 'agent'}>
                    {props.agent}
                  </PanelVisibility.Provider>
                </ChatHeaderTarget.Provider>
              </section>
            )}
          </ChatModeContext.Provider>
        </div>
      </aside>
    </PanelActivityContext.Provider>
  )
}
