import { FluentIcon } from '@nawa/ui'
/**
 * Icon set for the markdown app. Everything that exists in the docs ribbon
 * library is re-exported from there so glyph style stays uniform across the
 * suite; the handful of markdown-only glyphs below are drawn on the same
 * 16-grid / pinned-stroke contract. (Long term this belongs in packages/ui.)
 */

import type { ReactNode } from 'react'

export {
  IconBullets,
  IconCaret,
  IconNumbered,
  IconOutlineView,
  IconIndentDec,
  IconIndentInc,
  IconTable,
  IconPicture,
  IconLink,
  IconSave,
  IconUndo,
  IconRedo,
  IconCopy,
  IconSearch,
  IconEyeOff,
  IconSpellcheck,
} from '../../../../docs/src/renderer/components/icons'

interface IconProps {
  size?: number
}

/** same pinned-stroke rule as the docs icon library */
function pinnedStroke(size: number): number {
  const painted = size >= 20 ? 1.5 : size >= 13 ? 1.25 : 1.1
  return (painted * 16) / size
}

function Svg({ size = 20, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={pinnedStroke(size)}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  )
}

export function IconTaskList(props: IconProps) {
  return <FluentIcon name="TaskListSquareLtr" size={props.size ?? 20} />
}

export function IconHr(props: IconProps) {
  return <FluentIcon name="Subtract" size={props.size ?? 20} />
}

/* raw-text lines with a caret — reads as "the text itself", and stays clear of
 * the chevron pair IconInlineCode already uses for inline-code formatting */
export function IconSourceCode(props: IconProps) {
  return <FluentIcon name="Code" size={props.size ?? 20} />
}

/* knobs sit at different offsets on purpose: three flush-left lines read as a
 * hamburger/overflow menu, and left-aligned dots collide with IconBullets */
export function IconProperties(props: IconProps) {
  return <FluentIcon name="Settings" size={props.size ?? 20} />
}

/* ── table-menu glyphs: insert = explicit "+", delete = explicit "×" ──
 * (redrawn locally — the docs arrow variants read as "move" at 15px) */

export function IconRowInsertAbove(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 1.7v4M6 3.7h4" />
      <rect x="2.2" y="7.8" width="11.6" height="6" rx="0.8" />
      <path d="M2.2 10.8h11.6" strokeWidth="1" />
    </Svg>
  )
}

export function IconRowInsertBelow(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.2" y="2.2" width="11.6" height="6" rx="0.8" />
      <path d="M2.2 5.2h11.6" strokeWidth="1" />
      <path d="M8 10.3v4M6 12.3h4" />
    </Svg>
  )
}

export function IconColInsertLeft(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M1.7 8h4M3.7 6v4" />
      <rect x="7.8" y="2.2" width="6" height="11.6" rx="0.8" />
      <path d="M10.8 2.2v11.6" strokeWidth="1" />
    </Svg>
  )
}

export function IconColInsertRight(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.2" y="2.2" width="6" height="11.6" rx="0.8" />
      <path d="M5.2 2.2v11.6" strokeWidth="1" />
      <path d="M10.3 8h4M12.3 6v4" />
    </Svg>
  )
}

export function IconRowDelete(props: IconProps) {
  return <FluentIcon name="TableDeleteRow" size={props.size ?? 20} />
}

export function IconColDelete(props: IconProps) {
  return <FluentIcon name="TableDeleteColumn" size={props.size ?? 20} />
}

export function IconTableDelete(props: IconProps) {
  return <FluentIcon name="TableDelete" size={props.size ?? 20} />
}

export function IconHeaderRow(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2" y="3" width="12" height="10" rx="1" />
      <path d="M2 6.4h12M6.7 6.4V13M11.3 6.4V13" />
      <path d="M2.6 3.6h10.8v2.3H2.6z" fill="currentColor" stroke="none" opacity="0.35" />
    </Svg>
  )
}

export function IconInlineCode(props: IconProps) {
  return <FluentIcon name="Code" size={props.size ?? 20} />
}

export function IconQuoteMark(props: IconProps) {
  return <FluentIcon name="TextQuote" size={props.size ?? 20} />
}

/** cloud with an up arrow: the image host (pasted pictures upload here first) */
export function IconCloudUpload(props: IconProps) {
  return <FluentIcon name="CloudArrowUp" size={props.size ?? 20} />
}

export function IconBacklinks(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M9.5 3.5h4.2v9H9.5z" />
      <path d="M1.8 5.5h4.4M6.2 5.5L4.6 3.9M6.2 5.5L4.6 7.1" />
      <path d="M1.8 10.5h4.4M6.2 10.5L4.6 8.9M6.2 10.5l-1.6 1.6" />
    </Svg>
  )
}

export function IconBlockLink(props: IconProps) {
  return <FluentIcon name="Link" size={props.size ?? 20} />
}

export function IconTag(props: IconProps) {
  return <FluentIcon name="Tag" size={props.size ?? 20} />
}

export function IconGraph(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="3.4" r="1.9" />
      <circle cx="3" cy="12.2" r="1.9" />
      <circle cx="13" cy="12.2" r="1.9" />
      <path d="M7.1 5.1L3.9 10.4M8.9 5.1l3.2 5.3M4.9 12.2h6.2" />
    </Svg>
  )
}
