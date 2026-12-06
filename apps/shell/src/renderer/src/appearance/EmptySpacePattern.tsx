import type { CSSProperties } from 'react'
import { PatternArtwork } from './PatternArtwork'
import { useAppearancePreferences } from './appearance-store'
import './appearance.css'

export type PatternPlacement = 'chat' | 'directory' | 'sidebar'

export function EmptySpacePattern({
  placement,
  active = true,
}: {
  placement: PatternPlacement
  active?: boolean
}) {
  const preferences = useAppearancePreferences()
  if (preferences.pattern === 'none' || !preferences[placement]) return null
  return (
    <div
      className={`nawa-pattern-theme nawa-empty-pattern nawa-empty-pattern--${placement}`}
      data-pattern-placement={placement}
      data-pattern-style={preferences.pattern}
      data-intensity={preferences.intensity}
      data-color={preferences.color}
      data-active={active}
      aria-hidden="true"
    >
      <PatternArtwork pattern={preferences.pattern} />
    </div>
  )
}

/** Paint only the remainder allocated by the surrounding layout, never reserve space. */
export function PatternBlankSpace({
  placement,
  className = '',
  style,
}: {
  placement: PatternPlacement
  className?: string
  style?: CSSProperties
}) {
  return (
    <div
      className={`nawa-pattern-blank-space ${className}`.trim()}
      data-pattern-space-placement={placement}
      style={style}
      aria-hidden="true"
    >
      <EmptySpacePattern placement={placement} />
    </div>
  )
}

/** This flex space never reserves height or pushes folder rows into scrolling. */
export function SidebarPattern() {
  return (
    <div className="nawa-sidebar-pattern-space" aria-hidden="true">
      <EmptySpacePattern placement="sidebar" />
    </div>
  )
}
