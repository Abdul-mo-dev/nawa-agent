import { chatLabel, chatError } from './chat-feedback'
import { FluentIcon } from './fluent-icons'
import { useId, useState, type ReactNode } from 'react'

export interface ChatToolActivityItem {
  name?: string | undefined
  summary: string
  running?: boolean | undefined
  isError?: boolean | undefined
  output?: string | undefined
}

function StepIcon({ status }: { status: 'running' | 'done' | 'error' }) {
  return (
    <FluentIcon
      name={
        status === 'running'
          ? 'Hourglass'
          : status === 'error'
            ? 'DismissCircle'
            : 'CheckmarkCircle'
      }
      size={14}
    />
  )
}

/** Compact editor activity. Only the user changes expansion; streaming never moves the card. */
export function ChatToolActivity<T extends ChatToolActivityItem>({
  tools,
  lang = 'en',
  workingLabel,
  completedLabel,
  hasOutput = (tool) => !!tool.output,
  renderOutput = (tool) => (
    <div className="ai-tool-output">
      <details>
        <summary>{chatLabel(lang, 'output')}</summary>
        <div className="ai-tool-output-pre">{tool.output}</div>
      </details>
    </div>
  ),
}: {
  lang?: 'en' | 'ar' | 'ja'
  tools: readonly T[]
  workingLabel: string
  completedLabel: string
  /** Native result previews can exist without a text output. */
  hasOutput?: (tool: T) => boolean
  renderOutput?: (tool: T) => ReactNode
}) {
  const bodyId = useId()
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set())
  const failures = tools.filter((t) => !t.running && t.isError).length
  const running = tools.some((tool) => tool.running)
  const toggleStep = (index: number) => {
    setExpanded((previous) => {
      const next = new Set(previous)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }
  if (!tools.length) return null
  return (
    <div className="ai-work-group">
      <button
        type="button"
        className={`ai-work-group-summary${running ? ' running' : ''}`}
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((value) => !value)}
      >
        {running && !open && <span className="ai-tool-chip-spinner" aria-hidden="true" />}
        <span className="ai-work-group-label">
          {running ? workingLabel : completedLabel}
          {failures > 0 && (
            <span role="status" className="ai-msg-error">
              {' '}
              · {chatLabel(lang, 'failed')} · {failures}
            </span>
          )}
        </span>
        <span className={`ai-tool-chip-caret${open ? ' open' : ''}`} aria-hidden="true">
          ›
        </span>
      </button>
      <div id={bodyId} className={`ai-work-group-body${open ? ' open' : ''}`} hidden={!open}>
        {open && (
          <div className="ai-work-group-body-inner">
            {tools.map((tool, index) => {
              const available = !tool.running && !tool.isError && hasOutput(tool)
              const isOpen = expanded.has(index)
              const status = tool.running ? 'running' : tool.isError ? 'error' : 'done'
              return (
                <div key={index} className="ai-step-row">
                  <span className={`ai-step-icon ${status}`} aria-hidden="true">
                    <StepIcon status={status} />
                  </span>
                  <div className="ai-step-content">
                    {available ? (
                      <button
                        type="button"
                        className="ai-step-title clickable"

                        aria-expanded={isOpen}
                        onClick={() => toggleStep(index)}
                      >
                        {tool.isError ? chatError(lang, tool.output) : tool.summary}
                      </button>
                    ) : (
                      <span className="ai-step-title">
                        {tool.isError ? chatError(lang, tool.output) : tool.summary}
                      </span>
                    )}
                    {available && isOpen && (
                      <div className="ai-step-detail">{renderOutput(tool)}</div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
