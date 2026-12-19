import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { AnchoredPopover, SOURCE_LABELS } from '@nawa/ui'
import type { DirectorySelection } from '../../../application/ai/directory-selection'
import { SourceStatusBar } from '../SourceStatus'
import { Icon } from '../explorer/Icons'
import { useSidebarText } from '../explorer/sidebar-i18n'
import { useI18n } from '../locale'
import { resourcePaths } from '../../../shared/resource-selection'
import { PanelVisibility } from '../explorer/panel-state'

export function ChatResourceMenu({
  selection,
  disabled,
  onSelectFiles,
  onAddFolder,
  contextActions,
  contextNotice,
}: {
  selection: DirectorySelection
  disabled?: boolean
  onSelectFiles?: () => void
  onAddFolder?: () => void
  contextActions?: (close: () => void) => ReactNode
  contextNotice?: ReactNode
}) {
  const { s } = useSidebarText()
  const { lang } = useI18n()
  const paths = resourcePaths(selection)
  const [open, setOpen] = useState(false)
  const visible = useContext(PanelVisibility)
  useEffect(() => {
    if (!visible) setOpen(false)
  }, [visible])
  const anchor = useRef<HTMLButtonElement>(null)
  const close = () => setOpen(false)
  return (
    <SourceStatusBar
      paths={[...paths]}
      disabled={disabled}
      renderMenu={({ summary, count, content }) => (
        <div className="chat-composer-menu nawa-context-control">
          <button
            ref={anchor}
            type="button"
            className="chat-composer-menu-button nawa-composer-add"
            aria-label={s('Chat context')}
            aria-description={summary}
            title={summary}
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            <Icon name="plus" size={18} />
            <span className="chat-menu-summary">{summary}</span>
            <span className="chat-menu-count" aria-hidden="true">
              {count}
            </span>
          </button>
          {open && (
            <AnchoredPopover
              anchor={anchor.current}
              className="chat-composer-menu-panel nawa-chat-context-menu"
              label={s('Chat context')}
              role="region"
              placement="above"
              align={lang === 'ar' ? 'right' : 'left'}
              heightLimit={(height) => Math.min(height - 16, 420)}
              onClose={close}
            >
              <div className="nawa-context-actions">
                {onSelectFiles && (
                  <button
                    type="button"
                    className="set-btn"
                    onClick={() => {
                      close()
                      onSelectFiles()
                    }}
                  >
                    <Icon name="folder" size={16} />
                    {s('Choose files in workspace')}
                  </button>
                )}
                {onAddFolder && (
                  <button
                    type="button"
                    className="set-btn"
                    onClick={() => {
                      close()
                      onAddFolder()
                    }}
                  >
                    <Icon name="plus" size={16} />
                    {s('Add / open folder')}
                  </button>
                )}
                {contextActions?.(close)}
              </div>
              {contextNotice}
              {!!paths.length && (
                <ul className="nawa-chat-context-files">
                  {paths.map((path) => (
                    <li key={path} dir="auto" title={path}>
                      <Icon name={selection.files.includes(path) ? 'files' : 'folder'} size={15} />
                      <span>{path.split(/[\\/]/).filter(Boolean).at(-1) || path}</span>
                    </li>
                  ))}
                </ul>
              )}
              <details className="nawa-context-details">
                <summary>{SOURCE_LABELS[lang].details}</summary>
                <div className="chat-source-status-body">{content(close)}</div>
              </details>
            </AnchoredPopover>
          )}
        </div>
      )}
    />
  )
}
