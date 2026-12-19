import { FluentIcon } from '@nawa/ui'
/**
 * Icon set for the html app: everything shared re-exports from the docs
 * ribbon library so glyph style stays uniform across the suite; the html-only
 * glyphs below follow the same 16-grid / pinned-stroke contract.
 */

import type { ReactNode } from 'react'

export {
  IconAlignCenter,
  IconAlignLeft,
  IconAlignRight,
  IconBullets,
  IconCopy,
  IconCrop,
  IconFlipH,
  IconFlipV,
  IconLink,
  IconLock,
  IconPalette,
  IconPicture,
  IconPilcrow,
  IconRedo,
  IconRemoveBg,
  IconReplacePicture,
  IconRotateLeft,
  IconRotateRight,
  IconSave,
  IconSearch,
  IconSparkle,
  IconTable,
  IconTrash,
  IconUndo,
  IconWand,
} from '../../../../docs/src/renderer/components/icons'

interface IconProps {
  size?: number
}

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

export function IconPlus(props: IconProps) {
  return <FluentIcon name="Add" size={props.size ?? 20} />
}

/** insert: heading (an H letterform) */
export function IconHeading(props: IconProps) {
  return <FluentIcon name="TextHeader1" size={props.size ?? 20} />
}

/** insert: button (a pill with its label line) */
export function IconButton(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2" y="5" width="12" height="6" rx="3" />
      <path d="M5.5 8h5" />
    </Svg>
  )
}

/** insert: section (a block with a heading bar and body text) */
export function IconSection(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.5" y="2.5" width="11" height="11" rx="1" />
      <path d="M2.5 6h11M5 9h6" />
    </Svg>
  )
}

/** insert: divider (a rule between two text lines) */
export function IconDivider(props: IconProps) {
  return <FluentIcon name="Subtract" size={props.size ?? 20} />
}

export function IconMoveUp(props: IconProps) {
  return <FluentIcon name="ArrowUp" size={props.size ?? 20} />
}

export function IconMoveDown(props: IconProps) {
  return <FluentIcon name="ArrowDown" size={props.size ?? 20} />
}

export function IconCode(props: IconProps) {
  return <FluentIcon name="Code" size={props.size ?? 20} />
}

export function IconPreview(props: IconProps) {
  return <FluentIcon name="Eye" size={props.size ?? 20} />
}

export function IconSplitView(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.2" y="3" width="11.6" height="10" rx="1.4" />
      <path d="M8 3v10" />
    </Svg>
  )
}

export function IconSliders(props: IconProps) {
  return <FluentIcon name="Options" size={props.size ?? 20} />
}

export function IconChevronDown(props: IconProps) {
  return <FluentIcon name="ChevronDown" size={props.size ?? 20} />
}

export function IconExpand(props: IconProps) {
  return <FluentIcon name="ArrowExpand" size={props.size ?? 20} />
}

export function IconPlay(props: IconProps) {
  return <FluentIcon name="Play" size={props.size ?? 20} />
}

export function IconGlobe(props: IconProps) {
  return <FluentIcon name="Globe" size={props.size ?? 20} />
}

/** docs "AI Summarize" glyph (24-grid, drawn at the ribbon's big-button size) */
export function IconSummarize({ size = 24 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M13.875 21H12H6.5C5.39543 21 4.5 20.1046 4.5 19V5C4.5 3.89543 5.39543 3 6.5 3H17.5C18.6046 3 19.5 3.89543 19.5 5V9V12V13" />
      <path d="M8.00001 7H16" />
      <path d="M8.00007 10.2032H14.0001" />
      <path d="M8.00007 13.4062H12.0001" />
      <path d="M17 14L17.2579 14.697C17.5961 15.611 17.7652 16.068 18.0986 16.4014C18.432 16.7348 18.889 16.9039 19.803 17.2421L20.5 17.5L19.803 17.7579C18.889 18.0961 18.432 18.2652 18.0986 18.5986C17.7652 18.932 17.5961 19.389 17.2579 20.303L17 21L16.7421 20.303C16.4039 19.389 16.2348 18.932 15.9014 18.5986C15.568 18.2652 15.111 18.0961 14.197 17.7579L13.5 17.5L14.197 17.2421C15.111 16.9039 15.568 16.7348 15.9014 16.4014C16.2348 16.068 16.4039 15.611 16.7421 14.697L17 14Z" />
    </svg>
  )
}
