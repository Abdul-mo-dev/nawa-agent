import { FluentIcon } from '@nawa/ui'
import type { ReactElement, ReactNode } from 'react'

// ── ribbon icons (aligned with slides' rb-big visual language) ──

/** Constant painted stroke instead of proportional scaling — same rule as the
 *  slides icons: ~1.5px lines at 20px+, ~1.25px on 13-19px glyphs, ~1.1px below.
 *  stroke-width is in 24-canvas units: units = painted-px × 24 / rendered-px. */
export function pinnedStroke(size: number): number {
  const painted = size >= 20 ? 1.5 : size >= 13 ? 1.25 : 1.1
  return (painted * 24) / size
}

export function Icon({
  size = 28,
  children,
}: {
  size?: number
  children: ReactNode
}): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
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

export const IconThumbs = () => (
  <Icon>
    <rect x="4.5" y="5" width="6" height="6.5" rx="1" />
    <rect x="4.5" y="14" width="6" height="5" rx="1" />
    <path d="M14 6 L19.5 6 M14 10 L19.5 10 M14 15 L19.5 15 M14 18 L19.5 18" />
  </Icon>
)
export const IconHighlight = () => (
  <Icon>
    <path d="M6.04 15.09 L13.54 7.59 L16.63 10.68 L9.13 18.18 L6.04 18.18 L6.04 15.09 Z" />
    <path d="M13.54 6.71 L15.75 4.5 L18.84 7.59 L16.63 9.79" />
    <path d="M5.16 19.5 L17.51 19.5" strokeWidth={2.2} />
  </Icon>
)
export const IconUnderline = () => <FluentIcon name="TextUnderline" size={28} />
export const IconStrike = () => <FluentIcon name="TextStrikethrough" size={28} />
export const IconEditText = () => <FluentIcon name="TextEdit" size={28} />
export const IconInk = () => <FluentIcon name="Draw" size={28} />
export const IconRect = () => <FluentIcon name="Rectangle" size={28} />
export const IconEllipse = () => <FluentIcon name="Oval" size={28} />
export const IconArrow = () => <FluentIcon name="ArrowRight" size={28} />
export const IconNote = () => <FluentIcon name="Note" size={28} />
export const IconSign = () => <FluentIcon name="Signature" size={28} />
/** Certificate signing: a seal with ribbon tails */
export const IconCertSign = () => (
  <Icon>
    <circle cx="12" cy="9.5" r="4.5" />
    <path d="M9.6 9.6 L11.2 11.2 L14.6 7.8" />
    <path d="M9 13.4 L7.5 19.5 L12 17.4 L16.5 19.5 L15 13.4" />
  </Icon>
)
/** Signature panel: a shield with a check mark */
export const IconSignatures = () => <FluentIcon name="ShieldCheckmark" size={28} />
export const IconPreviousField = () => (
  <Icon>
    <rect x="6" y="4.5" width="12" height="15" rx="1.5" />
    <path d="M14.5 8 L10.5 12 L14.5 16" />
  </Icon>
)
export const IconNextField = () => (
  <Icon>
    <rect x="6" y="4.5" width="12" height="15" rx="1.5" />
    <path d="M9.5 8 L13.5 12 L9.5 16" />
  </Icon>
)
export const IconCompleteForm = () => (
  <Icon>
    <rect x="4.5" y="5" width="15" height="14" rx="1.5" />
    <path d="M8 12 L10.8 14.8 L16.5 9" />
  </Icon>
)
export const IconFormAiFill = () => (
  <Icon>
    <path d="M5 4.5 H15 L19 8.5 V19.5 H5 Z" />
    <path d="M8 11 H13 M8 14.5 H11.5" />
    <path d="M17 12.5 L17.7 14.3 L19.5 15 L17.7 15.7 L17 17.5 L16.3 15.7 L14.5 15 L16.3 14.3 Z" />
  </Icon>
)
export const IconFormText = () => (
  <Icon>
    <path d="M5 6 H19 M12 6 V19 M8.5 19 H15.5" />
  </Icon>
)
export const IconFormCheck = () => <FluentIcon name="CheckboxChecked" size={28} />
export const IconFieldText = () => (
  <Icon>
    <rect x="3.5" y="7" width="17" height="10" rx="1.5" />
    <path d="M7 10.5 H12 M9.5 10.5 V14" />
    <path d="M15.5 10 V14.5" strokeDasharray="1.2 1.6" />
  </Icon>
)
export const IconFieldCheckbox = () => <FluentIcon name="CheckboxUnchecked" size={28} />
export const IconFieldSignature = () => <FluentIcon name="Signature" size={28} />
export const IconFieldDate = () => <FluentIcon name="Calendar" size={28} />
export const IconFieldRadio = () => <FluentIcon name="RadioButton" size={28} />
export const IconFieldChoice = () => (
  <Icon>
    <rect x="3.5" y="7" width="17" height="10" rx="1.5" />
    <path d="M7 12 H12" />
    <path d="M15 10.5 L17 13.5 L19 10.5" />
  </Icon>
)
export const IconFieldDetect = () => (
  <Icon>
    <path d="M4 8 V5.5 A1.5 1.5 0 0 1 5.5 4 H8 M16 4 H18.5 A1.5 1.5 0 0 1 20 5.5 V8 M20 16 V18.5 A1.5 1.5 0 0 1 18.5 20 H16 M8 20 H5.5 A1.5 1.5 0 0 1 4 18.5 V16" />
    <rect x="7.5" y="9.5" width="9" height="5" rx="1" />
  </Icon>
)
export const IconFieldArrange = () => (
  <Icon>
    <path d="M4 3.5 V20.5" />
    <rect x="7" y="6" width="13" height="4.5" rx="1" />
    <rect x="7" y="13.5" width="8" height="4.5" rx="1" />
  </Icon>
)
export const IconFieldKeep = () => (
  <Icon>
    <rect x="3.5" y="4" width="11" height="7" rx="1.5" />
    <rect x="9.5" y="13" width="11" height="7" rx="1.5" />
    <path d="M17 6.5 H20.5 M18.75 4.75 V8.25" />
  </Icon>
)
export const IconFieldPreview = () => <FluentIcon name="Eye" size={28} />
export const IconFormCross = () => <FluentIcon name="Dismiss" size={28} />
export const IconExportImg = () => (
  <Icon>
    <rect x="4.5" y="6.75" width="15" height="10.5" rx="1" />
    <circle cx="9" cy="10.55" r="1.2" />
    <path d="M4.8 14.95 L9 11.75 L12.4 14.35 L15 12.35 L19.2 15.75" />
  </Icon>
)
export const IconConvertPdf = () => (
  <Icon>
    <path d="M5.6 9.6 A 7.1 7.1 0 0 1 18.1 7.7" />
    <path d="M18.4 4.3 L18.4 7.9 L14.8 7.9" />
    <path d="M18.4 14.4 A 7.1 7.1 0 0 1 5.9 16.3" />
    <path d="M5.6 19.7 L5.6 16.1 L9.2 16.1" />
  </Icon>
)
export const IconInsertImage = () => <FluentIcon name="ImageAdd" size={28} />
export const IconEditImage = () => <FluentIcon name="ImageEdit" size={28} />
export const IconNight = () => <FluentIcon name="WeatherMoon" size={28} />
export const IconSpread = () => <FluentIcon name="BookOpen" size={28} />
export const IconSinglePage = () => <FluentIcon name="Document" size={28} />
export const IconWatermark = () => (
  <Icon>
    <rect x="4.5" y="5.04" width="15" height="13.93" rx="1.07" />
    <path d="M7.71 15.75 L15.75 7.71" />
    <path d="M7.71 11.46 L11.46 7.71 M12.54 15.75 L16.29 12" />
  </Icon>
)
export const IconProps = () => (
  <Icon>
    <circle cx="12" cy="12" r="7.5" />
    <path d="M12 10.96 L12 15.65" />
    <circle cx="12" cy="8.46" r="0.94" fill="currentColor" stroke="none" />
  </Icon>
)
export const IconRotateL = () => <FluentIcon name="ArrowRotateCounterclockwise" size={28} />
export const IconRotateR = () => <FluentIcon name="ArrowRotateClockwise" size={28} />
export const IconDeletePage = () => <FluentIcon name="DocumentDelete" size={28} />
export const IconExtract = () => (
  <Icon>
    <path d="M7.2 4.5 H13.2 L16.7 8 V11.5" />
    <path d="M6.2 5.5 V18.5 A1 1 0 0 0 7.2 19.5 H11.2" />
    <path d="M14.95 13.5 V19 M12.2 16.5 L14.95 19.25 L17.7 16.5" />
  </Icon>
)
export const IconInsertPdf = () => <FluentIcon name="DocumentPdf" size={28} />
export const IconInsertBlank = () => <FluentIcon name="DocumentAdd" size={28} />
export const IconRotateAll = () => (
  <Icon>
    <rect x="8.5" y="8.5" width="7" height="9" rx="0.8" />
    <path d="M6.2 6.2 A 8.2 8.2 0 0 1 17.8 6.2" />
    <path d="M17.8 3.4 L17.8 6.4 L14.8 6.4" />
    <path d="M17.8 17.8 A 8.2 8.2 0 0 1 6.2 17.8" />
    <path d="M6.2 20.6 L6.2 17.6 L9.2 17.6" />
  </Icon>
)
export const IconReverse = () => (
  <Icon>
    <path d="M9 5.5 L9 18 M6.5 8 L9 5.5 L11.5 8" />
    <path d="M15 6 L15 18.5 M12.5 16 L15 18.5 L17.5 16" />
  </Icon>
)
export const IconSplitPdf = () => (
  <Icon>
    <rect x="4.5" y="6.5" width="6.2" height="11" rx="0.8" />
    <rect x="13.3" y="6.5" width="6.2" height="11" rx="0.8" />
    <path d="M12 4.6 V7 M12 9.4 V11.8 M12 14.2 V16.6 M12 19 V19.4" />
  </Icon>
)
export const IconMergePdf = () => (
  <Icon>
    <path d="M4.5 6.5 H8.5 V17.5 H4.5 Z" />
    <path d="M15.5 6.5 H19.5 V17.5 H15.5 Z" />
    <path d="M10 9 L12 12 L10 15 M14 9 L12 12 L14 15" />
  </Icon>
)
export const IconMergePages = () => (
  <Icon>
    <rect x="5" y="4.5" width="14" height="15" rx="1" />
    <path d="M12 4.5 V19.5 M5 12 H19" />
  </Icon>
)

export const IconReplacePages = () => (
  <Icon>
    <rect x="4.5" y="7.5" width="9" height="12" rx="1" />
    <rect x="10.5" y="4.5" width="9" height="12" rx="1" strokeDasharray="2.2 1.8" />
  </Icon>
)
export const IconSplitPages = () => (
  <Icon>
    <rect x="5" y="4.5" width="14" height="15" rx="1" />
    <path d="M12 4.5 V19.5" strokeDasharray="2.2 1.8" />
    <path d="M8.2 12 L5.8 12 M6.6 10.8 L5.4 12 L6.6 13.2 M15.8 12 L18.2 12 M17.4 10.8 L18.6 12 L17.4 13.2" />
  </Icon>
)
export const IconCropPages = () => (
  <Icon>
    <path d="M7.5 4.5 V16.5 H19.5" />
    <path d="M4.5 7.5 H16.5 V19.5" />
  </Icon>
)
export const IconPageSize = () => (
  <Icon>
    <rect x="4.5" y="4.5" width="15" height="15" rx="1" />
    <rect x="8.5" y="8.5" width="7" height="9" rx="0.8" strokeDasharray="2 1.6" />
  </Icon>
)
export const IconFitWidth = () => (
  <Icon>
    <path d="M4.5 5.57 L4.5 18.43 M19.5 5.57 L19.5 18.43" />
    <path d="M7.71 12 L16.29 12 M10.07 9.64 L7.71 12 L10.07 14.36 M13.93 9.64 L16.29 12 L13.93 14.36" />
  </Icon>
)
export const IconFitPage = () => <FluentIcon name="FullScreenMaximize" size={28} />
export const IconOutline = () => <FluentIcon name="TextBulletListLtr" size={28} />
export const IconDrawColor = () => (
  <Icon>
    <path d="M12 4.5 C14.2 7.3 17.25 9.2 17.25 12.4 C17.25 15.4 14.9 17.5 12 17.5 C9.1 17.5 6.75 15.4 6.75 12.4 C6.75 9.2 9.8 7.3 12 4.5 Z" />
  </Icon>
)
/* dropdown chevron, same glyph as slides' RbCaret */
export const RbCaret = () => <FluentIcon name="ChevronDown" size={10} className="rb-caret" />
export const IconSearch = () => <FluentIcon name="Search" size={28} />
export const IconPrint = () => <FluentIcon name="Print" size={28} />
export const IconUndo = () => (
  <FluentIcon name="ArrowUndo" size={16} className="ui-directional-icon" />
)
export const IconRedo = () => (
  <FluentIcon name="ArrowRedo" size={16} className="ui-directional-icon" />
)
export const IconSave = () => <FluentIcon name="Save" size={16} />

// ── selection-popup icons (14px; bring-forward / send-backward / trash) ──

export const IconLayerUp = () => (
  <Icon size={18}>
    <rect x="9.5" y="4.5" width="10" height="10" rx="1" />
    <path d="M14.5 19.5 H5.5 A1 1 0 0 1 4.5 18.5 V9.5" />
  </Icon>
)
export const IconLayerDown = () => (
  <Icon size={18}>
    <rect x="4.5" y="9.5" width="10" height="10" rx="1" />
    <path d="M9.5 4.5 H18.5 A1 1 0 0 1 19.5 5.5 V14.5" />
  </Icon>
)
export const IconTrash = () => <FluentIcon name="Delete" size={18} />
export const IconRotateCw = () => <FluentIcon name="ArrowRotateClockwise" size={18} />
export const IconRotateCcw = () => <FluentIcon name="ArrowRotateCounterclockwise" size={18} />
export const IconSwapImage = () => (
  <Icon size={18}>
    <rect x="4" y="6.5" width="11" height="11" rx="1" />
    <circle cx="7.5" cy="10" r="1.2" />
    <path d="M4.5 16 L8.5 12.5 L11 15 L12.5 13.5 L15 16" />
    <path d="M17 4.5 H19 A1 1 0 0 1 20 5.5 V13" />
    <path d="M18.2 11.2 L20 13 L21.8 11.2" />
  </Icon>
)
export const IconFlipH = () => (
  <Icon size={18}>
    <path d="M12 3.5 V20.5" strokeDasharray="2.6 2.2" />
    <path d="M8.5 7 V17 L3.5 17 Z" />
    <path d="M15.5 7 V17 L20.5 17 Z" />
  </Icon>
)
export const IconFlipV = () => (
  <Icon size={18}>
    <path d="M3.5 12 H20.5" strokeDasharray="2.6 2.2" />
    <path d="M7 8.5 H17 L17 3.5 Z" />
    <path d="M7 15.5 H17 L17 20.5 Z" />
  </Icon>
)
export const IconCrop = () => <FluentIcon name="Crop" size={18} />
export const IconCutout = () => (
  <Icon size={18}>
    <path d="M13.5 6.5 L17.5 10.5 L8 20 H4 V16 Z" />
    <path d="M16 4 L20 8" />
    <path d="M18.5 12.5 L19.4 14.6 L21.5 15.5 L19.4 16.4 L18.5 18.5 L17.6 16.4 L15.5 15.5 L17.6 14.6 Z" />
  </Icon>
)
export const IconOpacity = () => (
  <Icon size={18}>
    <path d="M12 3.5 C12 3.5 5.5 10 5.5 14.5 A6.5 6.5 0 0 0 18.5 14.5 C18.5 10 12 3.5 12 3.5 Z" />
    <path d="M12 18.2 A3.7 3.7 0 0 1 8.3 14.5" />
  </Icon>
)

/** One-click AI feature glyphs (same 24-canvas/1.5-stroke artwork as the docs ribbon) */
export const IconAiSummarize = () => (
  <svg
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
    <path
      d="M17 14L17.2579 14.697C17.5961 15.611 17.7652 16.068 18.0986 16.4014C18.432 16.7348 18.889 16.9039 19.803 17.2421L20.5 17.5L19.803 17.7579C18.889 18.0961 18.432 18.2652 18.0986 18.5986C17.7652 18.932 17.5961 19.389 17.2579 20.303L17 21L16.7421 20.303C16.4039 19.389 16.2348 18.932 15.9014 18.5986C15.568 18.2652 15.111 18.0961 14.197 17.7579L13.5 17.5L14.197 17.2421C15.111 16.9039 15.568 16.7348 15.9014 16.4014C16.2348 16.068 16.4039 15.611 16.7421 14.697L17 14Z"
      strokeLinejoin="round"
    />
  </svg>
)
export const IconAiKeyPoints = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d="M4 5H20" />
    <path d="M4 9H16" />
    <path d="M4 13H11" />
    <path d="M4 17H10" />
    <path
      d="M17 14L17.2579 14.697C17.5961 15.611 17.7652 16.068 18.0986 16.4014C18.432 16.7348 18.889 16.9039 19.803 17.2421L20.5 17.5L19.803 17.7579C18.889 18.0961 18.432 18.2652 18.0986 18.5986C17.7652 18.932 17.5961 19.389 17.2579 20.303L17 21L16.7421 20.303C16.4039 19.389 16.2348 18.932 15.9014 18.5986C15.568 18.2652 15.111 18.0961 14.197 17.7579L13.5 17.5L14.197 17.2421C15.111 16.9039 15.568 16.7348 15.9014 16.4014C16.2348 16.068 16.4039 15.611 16.7421 14.697L17 14Z"
      strokeLinejoin="round"
    />
  </svg>
)

// ── password dialog (Lucide eye / eye-off / alert, shared DS field icons) ──

export function IconEye({ size = 16 }: { size?: number }): ReactElement {
  return <FluentIcon name="Eye" size={size} />
}

export function IconEyeOff({ size = 16 }: { size?: number }): ReactElement {
  return <FluentIcon name="EyeOff" size={size} />
}

export function IconAlert({ size = 13 }: { size?: number }): ReactElement {
  return <FluentIcon name="Warning" size={size} />
}
