import { ChatMenuSection } from './ChatOptionsMenu'
import { FluentIcon } from './fluent-icons'
import type { Lang } from '@nawa/i18n'
import { ChatComposerMenu } from './ChatComposerMenu'
import { CHAT_LABELS } from './ChatMessageActions'
import { IconBranch } from './icons'
import type { ReactNode } from 'react'

export function ChatBranchMenu({
  lang,
  versions,
  activeId,
  disabled = false,
  onSelect,
  inOptions = false,
  header = false,
  actions,
}: {
  lang: Lang
  versions: readonly { id: string; label: string }[]
  activeId: string | undefined
  disabled?: boolean
  onSelect(id: string): void
  inOptions?: boolean
  header?: boolean
  actions?: (close: () => void) => ReactNode
}) {
  if (versions.length < 2 && !actions) return null
  const selected = versions.findIndex((version) => version.id === activeId)
  const labels = CHAT_LABELS[lang]
  const choices = (close: () => void) => (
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
          <FluentIcon
            name={version.id === activeId ? 'RadioButtonSelected' : 'RadioButton'}
            size={14}
          />
        </button>
      ))}
      {actions?.(close)}
    </div>
  )
  if (inOptions)
    return (
      <ChatMenuSection label={labels.versions} disabled={disabled}>
        {choices(() => {})}
      </ChatMenuSection>
    )
  return (
    <ChatComposerMenu
      lang={lang}
      label={labels.versions}
      summary={
        header && selected >= 0 && versions.length > 1
          ? `\u2066${selected + 1}/${versions.length}\u2069`
          : selected < 0 || header
            ? labels.versions
            : `\u2066${selected + 1} / ${versions.length}\u2069 · ${versions[selected]!.label}`
      }
      icon={<IconBranch size={14} />}
      className={`chat-composer-versions${header ? ' chat-header-versions' : ''}`}
      panelClassName="chat-composer-branches-menu"
      disabled={disabled}
      role="menu"
      placement={header ? 'below' : 'above'}
    >
      {choices}
    </ChatComposerMenu>
  )
}
