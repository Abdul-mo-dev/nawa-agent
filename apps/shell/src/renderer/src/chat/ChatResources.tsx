import { useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { AnchoredMenu, ChatModelPicker } from '@nawa/ui'
import type { DirectorySelection } from '../../../application/ai/directory-selection'
import { SourceStatusBar } from '../SourceStatus'
import { Icon } from '../explorer/Icons'
import { useSidebarText } from '../explorer/sidebar-i18n'

import { resourcePaths } from '../../../shared/resource-selection'

/** Identical resource and model placement, with optional runtime-specific controls. */
export function ChatResourceRow({
  selection,
  disabled,
  model,
  extra,
  sourceOverride,
}: {
  selection: DirectorySelection
  disabled?: boolean
  model: ComponentProps<typeof ChatModelPicker>
  extra?: ReactNode
  sourceOverride?: ReactNode
}) {
  return (
    <div className="chat-composer-sources">
      {sourceOverride ?? (
        <div className="nawa-composer-source-status">
          {extra}
          <SourceStatusBar paths={[...resourcePaths(selection)]} disabled={disabled} />
        </div>
      )}
      <div className="nawa-composer-model">
        <ChatModelPicker {...model} />
      </div>
    </div>
  )
}

/** Identical context controls for the two shell chat modes. */
export function ChatResourceMenu({
  selection,
  onSelectFiles,
  onAddFolder,
}: {
  selection: DirectorySelection
  onSelectFiles?: () => void
  onAddFolder?: () => void
}) {
  const { s } = useSidebarText()
  const paths = resourcePaths(selection)
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  return (
    <div className="nawa-composer-add-anchor">
      <button
        ref={anchor}
        type="button"
        className="nawa-composer-add"
        aria-label={s('Chat context')}
        title={s('Chat context')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="plus" size={21} />
      </button>
      {open && (
        <AnchoredMenu
          anchor={anchor.current}
          className="nawa-chat-context-menu"
          label={s('Chat context')}
          placement="above"
          onClose={() => setOpen(false)}
        >
          <p>{s('Choose files from the Files panel, then ask a question.')}</p>
          {!!paths.length && (
            <ul className="nawa-chat-context-files">
              {paths.map((path) => (
                <li key={path} dir="auto" title={path}>
                  {path.split(/[\\/]/).filter(Boolean).at(-1) || path}
                </li>
              ))}
            </ul>
          )}
          {onSelectFiles && (
            <button
              type="button"
              role="menuitem"
              className="set-btn"
              onClick={() => {
                setOpen(false)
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
              role="menuitem"
              className="set-btn"
              onClick={() => {
                setOpen(false)
                onAddFolder()
              }}
            >
              <Icon name="plus" size={16} />
              {s('Add / open folder')}
            </button>
          )}
        </AnchoredMenu>
      )}
    </div>
  )
}
