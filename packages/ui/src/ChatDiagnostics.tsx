import { useState, useRef } from 'react'
import type { Lang } from '@nawa/i18n'
import { FluentIcon } from './fluent-icons'
import { chatLabel } from './chat-feedback'
import { recentDiagnostics, clearDiagnostics } from './chat-diagnostics'

export function DiagnosticPreview({ lang, report }: { lang: Lang; report: string }) {
  const [status, setStatus] = useState<'copied' | 'copyFailed' | null>(null)
  return (
    <>
      <pre
        dir="ltr"
        style={{
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          maxHeight: '40vh',
          overflow: 'auto',
          userSelect: 'text',
        }}
      >
        {report}
      </pre>
      <button
        type="button"
        className="ws-chat-close"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(report)
            setStatus('copied')
          } catch {
            setStatus('copyFailed')
          }
        }}
      >
        {chatLabel(lang, 'copy')}
      </button>
      {status && <span role="status">{chatLabel(lang, status)}</span>}
    </>
  )
}

export function useDiagnosticsDialog(lang: Lang) {
  const ref = useRef<HTMLDialogElement>(null)
  const [report, setReport] = useState('')
  const [status, setStatus] = useState<'cleared' | 'request' | null>(null)
  return {
    item: (
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          setReport(JSON.stringify(recentDiagnostics(), null, 2))
          setStatus(null)
          ref.current?.showModal()
        }}
      >
        <FluentIcon name="Info" size={16} />
        {chatLabel(lang, 'support')}
      </button>
    ),
    dialog: (
      <dialog
        ref={ref}
        aria-label={chatLabel(lang, 'support')}
        className="nawa-chat-diagnostics"
        onClose={() => setReport('')}
      >
        <strong>{chatLabel(lang, 'support')}</strong>
        <p>{chatLabel(lang, 'recent')}</p>
        {report && <DiagnosticPreview key={report} lang={lang} report={report} />}
        <div
          style={{
            display: 'flex',
            gap: 8,
            flexWrap: 'wrap',
            justifyContent: 'end',
            marginTop: 12,
          }}
        >
          <button
            type="button"
            onClick={() => {
              try {
                clearDiagnostics()
                setReport('[]')
                setStatus('cleared')
              } catch {
                setStatus('request')
              }
            }}
          >
            {chatLabel(lang, 'clear')}
          </button>
          <button type="button" onClick={() => ref.current?.close()}>
            {chatLabel(lang, 'close')}
          </button>
        </div>
        {status && <p role="status">{chatLabel(lang, status)}</p>}
      </dialog>
    ),
  }
}
