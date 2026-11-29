import type { Lang } from '@nawa/i18n'
import { ChatComposerMenu } from './ChatComposerMenu'
import { CHAT_LABELS } from './ChatMessageActions'
import { IconBranch } from './icons'

export function ChatBranchMenu({
  lang,
  versions,
  activeId,
  disabled = false,
  onSelect,
}: {
  lang: Lang
  versions: readonly { id: string; label: string }[]
  activeId: string | undefined
  disabled?: boolean
  onSelect(id: string): void
}) {
  if (versions.length < 2) return null
  const selected = versions.findIndex((version) => version.id === activeId)
  const labels = CHAT_LABELS[lang]
  return (
    <ChatComposerMenu
      lang={lang}
      label={labels.versions}
      summary={
        selected < 0
          ? labels.versions
          : `\u2066${selected + 1} / ${versions.length}\u2069 · ${versions[selected]!.label}`
      }
      icon={<IconBranch size={14} />}
      className="chat-composer-versions"
      panelClassName="chat-composer-branches-menu"
      disabled={disabled}
      role="menu"
    >
      {(close) => (
        <div className="chat-composer-branch-options" role="none">
          {versions.map((version, index) => (
            <button
              key={version.id}
              type="button"
              role="menuitemradio"
              aria-checked={version.id === activeId}
              className="chat-composer-branch-option"
              disabled={disabled}
              onClick={() => {
                close()
                if (version.id !== activeId) onSelect(version.id)
              }}
            >
              <span>
                <bdi dir="ltr">
                  {index + 1} / {versions.length}
                </bdi>{' '}
                · <bdi>{version.label}</bdi>
              </span>
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" />
                {version.id === activeId && <circle cx="8" cy="8" r="2.5" fill="currentColor" />}
              </svg>
            </button>
          ))}
        </div>
      )}
    </ChatComposerMenu>
  )
}
