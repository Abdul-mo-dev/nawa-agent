import { chatError, chatLabel, type Lang } from '@nawa/i18n'

/** Failures are plain text. Only a separately recorded answer may appear above them. */
export function ChatFailureNotice({
  lang,
  reason,
  partial,
  stopped,
}: {
  lang: Lang
  reason: unknown
  partial?: string | undefined
  stopped?: boolean | undefined
}) {
  return (
    <>
      {partial && (
        <div dir="auto" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          <strong>{chatLabel(lang, 'partial')}</strong>
          <br />
          {partial}
        </div>
      )}
      <div role={stopped ? 'status' : 'alert'} className="ai-msg-error">
        {stopped ? chatLabel(lang, 'stopped') : chatError(lang, reason)}
      </div>
    </>
  )
}
