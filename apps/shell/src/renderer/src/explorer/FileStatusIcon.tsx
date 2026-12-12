import { useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './file-status.css'

export type FileStatusState = 'busy' | 'ready' | 'waiting' | 'failed' | 'attention' | 'unavailable'
type StatusGlyph = 'check' | 'library' | 'table'
const statusGlyphs: Record<StatusGlyph, string> = {
  check: 'm4 10 4 4 8-9',
  library: 'M2.5 3h3v13h-3ZM8.5 3h3v13h-3ZM13 4l2.8-.8 3.2 12-2.8.8ZM2 18h16',
  table: 'M2 3h16v14H2ZM2 8h16M7 3v14M12 8v9',
}

/** File readiness stays in Explorer. Hover and keyboard focus expose the same details. */
export function FileStatusIcon({
  state,
  label,
  details = [],
  percent,
  expanded = false,
  readyIcon = 'check',
  idleIcon,
}: {
  state: FileStatusState
  label: string
  details?: string[]
  percent?: number
  expanded?: boolean
  readyIcon?: StatusGlyph
  idleIcon?: 'library' | 'table'
}) {
  const id = useId()
  const anchor = useRef<HTMLSpanElement>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const show = () => {
    const bounds = anchor.current?.getBoundingClientRect()
    if (!bounds) return
    setPosition({
      left: Math.max(
        12,
        Math.min(bounds.left, window.innerWidth - Math.min(320, window.innerWidth - 24) - 12),
      ),
      top: bounds.top - 8,
    })
  }
  const progress = percent === undefined ? undefined : Math.max(0, Math.min(100, percent))
  const glyph = state === 'ready' ? readyIcon : state === 'waiting' ? idleIcon : undefined
  return (
    <>
      <span
        ref={anchor}
        className={`nawa-file-status is-${state}`}
        role="img"
        tabIndex={0}
        title=""
        aria-label={label}
        aria-describedby={position ? id : undefined}
        data-state={state}
        onMouseEnter={show}
        onMouseLeave={() => setPosition(null)}
        onFocus={show}
        onBlur={() => setPosition(null)}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Escape') setPosition(null)
        }}
      >
        <svg
          data-icon={glyph}
          width="18"
          height="18"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {state === 'busy' ? (
            <>
              <circle cx="10" cy="10" r="7" opacity=".2" />
              {progress !== undefined && (
                <circle
                  cx="10"
                  cy="10"
                  r="8.5"
                  strokeWidth="1"
                  pathLength="100"
                  strokeDasharray={`${progress} 100`}
                  transform="rotate(-90 10 10)"
                />
              )}
              <circle
                className="nawa-file-status-spinner"
                cx="10"
                cy="10"
                r={progress === undefined ? 7 : 5.5}
                pathLength="100"
                strokeDasharray="28 100"
                transform="rotate(-90 10 10)"
              />
            </>
          ) : glyph ? (
            <path d={statusGlyphs[glyph]} />
          ) : state === 'waiting' ? (
            <>
              <circle cx="10" cy="10" r="7" />
              <path d="M10 6v4l3 2" />
            </>
          ) : state === 'failed' ? (
            <path d="m5 5 10 10M15 5 5 15" />
          ) : state === 'attention' ? (
            <>
              <path d="m10 3 8 14H2Z" />
              <path d="M10 8v3M10 14h.01" />
            </>
          ) : (
            <path d="M5 10h10" />
          )}
        </svg>
      </span>
      {expanded && (
        <div className="nawa-file-status-details">
          <strong>{label}</strong>
          {details.filter(Boolean).map((detail, index) => (
            <div key={index}>{detail}</div>
          ))}
        </div>
      )}
      {position &&
        createPortal(
          <div
            id={id}
            role="tooltip"
            dir="auto"
            className="nawa-file-status-tooltip"
            style={{
              left: position.left,
              top: position.top,
              maxHeight: Math.max(0, Math.min(300, position.top - 12)),
              transform: 'translateY(-100%)',
            }}
          >
            <strong>{label}</strong>
            {details.filter(Boolean).map((detail, index) => (
              <div key={index}>{detail}</div>
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}
