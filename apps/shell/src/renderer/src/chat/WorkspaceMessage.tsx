import { ChatFailureNotice } from '@nawa/ui'
import { memo, type ReactNode } from 'react'
import { ChatMessageActions } from '@nawa/ui'
import type { HistoryMessage } from '../../../shared/conversation-api'
import type { DirectoryCitation } from '../../../shared/directory-evidence'
import { AnswerSourceStatus } from '../SourceStatus'
import { useSidebarText } from '../explorer/sidebar-i18n'
import { useI18n } from '../locale'
import { ActivityTimeline } from './activity/ActivityTimeline'
import { RichResponse } from './rich/RichResponse'
import type { WorkspaceMessageState } from './workspace-message-state'

export type WorkspaceRevision = 'edit' | 'retry' | 'regenerate' | 'delete'
interface Props extends WorkspaceMessageState {
  message: HistoryMessage
  chatId: string
  filesReady: boolean
  disabled: boolean
  onReview?: () => void
  onCitation: (citation: DirectoryCitation) => void
  onRevise: (messageId: string, kind: WorkspaceRevision, text?: string) => void | Promise<void>
  onBranch: (messageId: string) => void | Promise<void>
}

/** Stable data and callbacks keep settled Markdown out of token and composer updates. */
export const WorkspaceMessage = memo(function WorkspaceMessage({
  message,
  chatId,
  filesReady,
  disabled,
  showActions,
  exchangeActions,
  deleteCount,
  onReview,
  onCitation,
  onRevise,
  onBranch,
}: Props) {
  const { s } = useSidebarText()
  const { lang } = useI18n()
  const failed =
    message.role === 'assistant' && message.error && message.request?.outcome !== 'cancelled'
  const failure = message.request?.failure
  if (!failed && !message.text && !message.activity) return null
  const actions = (renderMessage?: (editor: ReactNode) => ReactNode) =>
    showActions ? (
      <ChatMessageActions
        renderMessage={renderMessage}
        text={message.text}
        lang={lang}
        disabled={disabled}
        deleteCount={deleteCount}
        onEdit={message.role === 'user' ? (text) => onRevise(message.id, 'edit', text) : undefined}
        onRetry={
          message.role === 'user' &&
          ['failed', 'cancelled', 'incomplete'].includes(message.request?.outcome ?? '')
            ? () => onRevise(message.id, 'retry')
            : undefined
        }
        onRegenerate={
          message.role === 'assistant' && !message.error && message.text
            ? () => onRevise(message.id, 'regenerate')
            : undefined
        }
        onBranch={exchangeActions ? () => onBranch(message.id) : undefined}
        onDelete={exchangeActions ? () => onRevise(message.id, 'delete') : undefined}
      />
    ) : null
  const renderMessage = (editor: ReactNode) => (
    <div
      className={`ws-chat-msg ws-chat-${message.role}${message.error ? ' ws-chat-error' : ''}`}
      aria-label={message.role === 'user' ? s('You') : 'Nawa'}
      title={[message.modelLabel, new Date(message.createdAt).toLocaleString()]
        .filter(Boolean)
        .join(' · ')}
    >
      <div dir="auto">
        {failed ? (
          <ChatFailureNotice
            lang={lang}
            partial={failure ? message.text : undefined}
            reason={failure ?? message.text}
          />
        ) : message.role === 'assistant' ? (
          <RichResponse
            text={message.text}
            lang={lang}
            scope={{ mode: 'workspace', chatId, messageId: message.id }}
            filesReady={filesReady}
            nav={{
              scheme: 'RAG:',
              isAllowed: (href) => !!message.citations?.some((citation) => citation.id === href),
              onNavigate: (href) => {
                const citation = message.citations?.find((value) => value.id === href)
                if (citation) onCitation(citation)
              },
            }}
          />
        ) : (
          (editor ?? message.text)
        )}
      </div>
      {message.role !== 'user' && !failed && actions()}
      {message.role === 'assistant' &&
        message.request?.outcome === 'completed' &&
        !!message.request.evidence?.length && (
          <AnswerSourceStatus evidence={message.request.evidence} at={message.createdAt} />
        )}
    </div>
  )
  return (
    <>
      {(message.text || failed) &&
        (message.role === 'user' ? actions(renderMessage) : renderMessage(null))}
      {message.activity && <ActivityTimeline activity={message.activity} onReview={onReview} />}
    </>
  )
})
