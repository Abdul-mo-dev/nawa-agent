import { useContext, type ReactNode } from 'react'
import { ChatContextMenu, contextLabels } from '@nawa/ui'
import type { DirectorySelection } from '../../../application/ai/directory-selection'
import { SourceStatusBar } from '../SourceStatus'
import { Icon } from '../explorer/Icons'
import { useI18n } from '../locale'
import { resourcePaths } from '../../../shared/resource-selection'
import { PanelVisibility } from '../explorer/panel-state'

interface Resources {
  selection: DirectorySelection
  disabled?: boolean | undefined
  onSelectFiles?: (() => void) | undefined
  onAddFolder?: (() => void) | undefined
  folders?: readonly { name: string; path: string }[] | undefined
  onChooseFolder?: ((path: string) => void) | undefined
  onDetachFolder?: (() => void) | undefined
  onRemoveContext?: ((path: string | null) => void) | undefined
  contextNotice?: ReactNode | undefined
}

export function ContextChips({ selection, onDetachFolder, onRemoveContext, disabled }: Resources) {
  const { lang } = useI18n()
  const t = contextLabels[lang]
  const paths = resourcePaths(selection)
  if (!paths.length) return null
  return (
    <div className="chat-skill-chips nawa-context-chips" aria-label={t.manage}>
      {paths.map((path) => {
        const remove =
          selection.opened === path
            ? onDetachFolder
            : onRemoveContext && (() => onRemoveContext(path))
        const name = path.split(/[\\/]/).filter(Boolean).at(-1) || path
        return (
          <span className="chat-skill-chip" key={path} title={path}>
            <Icon name={selection.files.includes(path) ? 'files' : 'folder'} size={14} />
            <span>
              <bdi>{name}</bdi>
            </span>
            {remove && (
              <button
                type="button"
                disabled={disabled}
                aria-label={t.remove + ' · ' + name}
                onClick={remove}
              >
                ×
              </button>
            )}
          </span>
        )
      })}
    </div>
  )
}

export function ChatResourceMenu({
  selection,
  disabled,
  onSelectFiles,
  onAddFolder,
  folders,
  onChooseFolder,
  onDetachFolder,
  onRemoveContext,
  contextNotice,
}: Resources) {
  const { lang } = useI18n()
  const t = contextLabels[lang]
  const paths = resourcePaths(selection)
  const visible = useContext(PanelVisibility)
  if (!visible) return null
  return (
    <SourceStatusBar
      paths={[...paths]}
      disabled={disabled}
      renderMenu={({ summary, content }) => (
        <ChatContextMenu
          lang={lang}
          placement="below"
          description={t.add + ' · ' + summary}
          sources={
            paths.length || contextNotice
              ? (close) => (
                  <>
                    {contextNotice}
                    {onRemoveContext &&
                      (selection.files.length + selection.directories.length > 0 ||
                        (onDetachFolder && selection.opened)) && (
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => {
                            close()
                            onRemoveContext(null)
                          }}
                        >
                          {t.clear}
                        </button>
                      )}
                    {content(close)}
                  </>
                )
              : null
          }
        >
          {(close) => (
            <>
              {onAddFolder && (
                <details>
                  <summary>{t.workspace}</summary>
                  {folders?.map(({ path, name }) => (
                    <button
                      key={path}
                      type="button"
                      disabled={disabled}
                      title={path}
                      aria-pressed={selection.opened === path}
                      onClick={() => {
                        close()
                        onChooseFolder?.(path)
                      }}
                    >
                      <Icon name="folder" size={16} />
                      <bdi>{name}</bdi>
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      close()
                      onAddFolder()
                    }}
                  >
                    {t.folder}
                  </button>
                </details>
              )}
              {onSelectFiles && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    close()
                    onSelectFiles()
                  }}
                >
                  {t.browse}
                </button>
              )}
            </>
          )}
        </ChatContextMenu>
      )}
    />
  )
}
