import type { ReactNode } from 'react'
import type { Lang } from '@nawa/i18n'
import { ChatComposerMenu } from './ChatComposerMenu'
import { FluentIcon } from './fluent-icons'

export const contextLabels = {
  en: {
    add: 'Add context',
    attach: 'Attach files',
    manage: 'Manage context',
    browse: 'Browse workspace files',
    workspace: 'Select workspace',
    clear: 'Clear added context',
    remove: 'Remove from chat',
    folder: 'Browse for a folder…',
  },
  ja: {
    add: 'コンテキストを追加',
    attach: 'ファイルを添付',
    manage: 'コンテキストを管理',
    browse: 'ワークスペースのファイルを参照',
    workspace: 'ワークスペースを選択',
    clear: '追加したコンテキストをクリア',
    remove: 'チャットから削除',
    folder: 'フォルダーを参照…',
  },
  ar: {
    add: 'إضافة سياق',
    attach: 'إرفاق ملفات',
    manage: 'إدارة السياق',
    browse: 'تصفح ملفات مساحة العمل',
    workspace: 'اختيار مساحة العمل',
    clear: 'مسح السياق المضاف',
    remove: 'إزالة من المحادثة',
    folder: 'استعراض المجلدات…',
  },
}

export function ChatContextMenu({
  lang,
  onAttach,
  children,
  sources,
  description,
  disabled,
  placement = 'above',
}: {
  lang: Lang
  onAttach?: (() => void) | undefined
  children?: (close: () => void) => ReactNode
  sources?: ReactNode | ((close: () => void) => ReactNode)
  description?: string
  disabled?: boolean
  placement?: 'above' | 'below'
}) {
  const t = contextLabels[lang]
  if (!onAttach && !children && !sources) return null
  return (
    <ChatComposerMenu
      lang={lang}
      label={t.add}
      description={description ?? t.add}
      disabled={!!disabled}
      placement={placement}
      className="nawa-context-control"
      buttonClassName="nawa-composer-add"
      panelClassName="nawa-chat-context-menu"
      icon={<FluentIcon name="Add" size={18} />}
    >
      {(close) => (
        <div className="nawa-context-actions">
          {onAttach && (
            <button
              type="button"
              onClick={() => {
                close()
                onAttach()
              }}
            >
              {t.attach}
            </button>
          )}
          {children?.(close)}
          {sources && (
            <details className="nawa-context-details" open={!onAttach && !children}>
              <summary>{t.manage}</summary>
              <div className="chat-source-status-body">
                {typeof sources === 'function' ? sources(close) : sources}
              </div>
            </details>
          )}
        </div>
      )}
    </ChatComposerMenu>
  )
}
