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
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {status === 'running' ? (
        <path d="M6.5 3.5h11M6.5 20.5h11M8 3.5v3.2c0 2.6 4 4.2 4 5.3 0 1.1 4 2.7 4 5.3v3.2M16 3.5v3.2c0 2.6-4 4.2-4 5.3 0 1.1-4 2.7-4 5.3v3.2" />
      ) : (
        <>
          <circle cx="12" cy="12" r="9" />
          <path
            d={
              status === 'error' ? 'm9.2 9.2 5.6 5.6M14.8 9.2l-5.6 5.6' : 'm8.5 12.4 2.4 2.4 4.6-5'
            }
          />
        </>
      )}
    </svg>
  )
}

/** Compact editor activity. Only the user changes expansion; streaming never moves the card. */
export function ChatToolActivity<T extends ChatToolActivityItem>({
  tools,
  workingLabel,
  completedLabel,
  hasOutput = (tool) => !!tool.output,
  renderOutput = (tool) => (
    <div className="ai-tool-output">
      <div className="ai-tool-output-pre">{tool.output}</div>
    </div>
  ),
}: {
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
        <span className="ai-work-group-label">{running ? workingLabel : completedLabel}</span>
        <span className={`ai-tool-chip-caret${open ? ' open' : ''}`} aria-hidden="true">
          ›
        </span>
      </button>
      <div id={bodyId} className={`ai-work-group-body${open ? ' open' : ''}`} hidden={!open}>
        {open && (
          <div className="ai-work-group-body-inner">
            {tools.map((tool, index) => {
              const available = !tool.running && hasOutput(tool)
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
                        data-tip={tool.name}
                        aria-expanded={isOpen}
                        onClick={() => toggleStep(index)}
                      >
                        {tool.summary}
                      </button>
                    ) : (
                      <span className="ai-step-title" data-tip={tool.name}>
                        {tool.summary}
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
