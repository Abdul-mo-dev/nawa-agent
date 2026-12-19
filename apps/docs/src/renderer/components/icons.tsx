import { FluentIcon } from '@nawa/ui'
/** Small monochrome SVG icons approximating Word's ribbon glyphs. */

import type { ReactNode } from 'react'

interface IconProps {
  size?: number
}

/** Constant painted stroke instead of proportional scaling: ~1.5px lines on
 *  20px+ glyphs, ~1.25px on the 13-19px ones, ~1.1px below (a proportional
 *  1-unit stroke would paint 1.75px at 28px and hairlines at small sizes).
 *  stroke-width is in 16-canvas units: units = painted-px × 16 / rendered-px.
 *  `paint` overrides the painted px: diagonal-heavy letterform icons pass 1.4
 *  as optical compensation — a slanted stroke's anti-aliasing spreads its ink
 *  over a wider footprint, so at an equal nominal width it reads a touch
 *  fatter than the axis-aligned line icons (pixel-measured on the ribbon). */
function pinnedStroke(size: number, paint?: number): number {
  const painted = paint ?? (size >= 20 ? 1.5 : size >= 13 ? 1.25 : 1.1)
  return (painted * 16) / size
}

function Svg({ size = 20, paint, children }: IconProps & { paint?: number; children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={pinnedStroke(size, paint)}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  )
}

export function IconBullets(props: IconProps) {
  return <FluentIcon name="TextBulletListLtr" size={props.size ?? 20} />
}

export function IconNumbered(props: IconProps) {
  return <FluentIcon name="TextNumberListLtr" size={props.size ?? 20} />
}

export function IconMultilevel(props: IconProps) {
  return <FluentIcon name="TextBulletListTree" size={props.size ?? 20} />
}

export function IconIndentDec(props: IconProps) {
  return <FluentIcon name="TextIndentDecreaseLtr" size={props.size ?? 20} />
}

export function IconIndentInc(props: IconProps) {
  return <FluentIcon name="TextIndentIncreaseLtr" size={props.size ?? 20} />
}

/* the whole "lines" family (align/indent/spacing/lists) shares the ink band
   y 3.44→12.98 so the row reads as one height */
export function IconAlignLeft(props: IconProps) {
  return <FluentIcon name="TextAlignLeft" size={props.size ?? 20} />
}

export function IconAlignCenter(props: IconProps) {
  return <FluentIcon name="TextAlignCenter" size={props.size ?? 20} />
}

export function IconAlignRight(props: IconProps) {
  return <FluentIcon name="TextAlignRight" size={props.size ?? 20} />
}

export function IconAlignJustify(props: IconProps) {
  return <FluentIcon name="TextAlignJustify" size={props.size ?? 20} />
}

export function IconDirLtr(props: IconProps) {
  return <FluentIcon name="TextDirectionHorizontalLtr" size={props.size ?? 20} />
}

export function IconDirRtl(props: IconProps) {
  return <FluentIcon name="TextDirectionHorizontalRtl" size={props.size ?? 20} />
}

export function IconLineSpacing(props: IconProps) {
  return <FluentIcon name="TextLineSpacing" size={props.size ?? 20} />
}

export function IconClearFormat(props: IconProps) {
  return <FluentIcon name="TextClearFormatting" size={props.size ?? 20} />
}

/* THE letter A — one canonical path shared by grow/shrink font, clear
   formatting, change case and font color, so every A in the ribbon is
   literally the same glyph (apex y4 → baseline y12.5, cap ≈ the 15px letter
   glyphs' cap height). dx slides it horizontally to make room for the
   companion element (arrow, eraser, lowercase a, …). */
function LetterA({ dx = 0 }: { dx?: number }) {
  return <path d={`M${2.43 + dx} 12.5 ${5.67 + dx} 4l3.25 8.5M${3.55 + dx} 9.56h4.24`} />
}

export function IconGrowFont(props: IconProps) {
  return (
    <Svg {...props} paint={1.4}>
      <LetterA />
      <path d="M12 12.1V4.6M9.93 6.67 12 4.6l2.07 2.07" />
    </Svg>
  )
}

export function IconShrinkFont(props: IconProps) {
  return (
    <Svg {...props} paint={1.4}>
      <LetterA />
      <path d="M12 4.6v7.5M9.93 10.03 12 12.1l2.07-2.07" />
    </Svg>
  )
}

/** change case (Aa): the shared A + a stroke-drawn lowercase a on the same baseline */
export function IconChangeCase(props: IconProps) {
  return <FluentIcon name="TextChangeCase" size={props.size ?? 20} />
}

/** font color: the shared A alone, centered; the color bar is rendered by the button */
export function IconFontColorA(props: IconProps) {
  return (
    <Svg {...props} paint={1.4}>
      <LetterA dx={2.33} />
    </Svg>
  )
}

/* Fluent-style sub/superscript: lowercase-x strokes + a stroked digit 2 in the
   corner (replaces the old HTML x<sub>2</sub> text glyphs that rendered smaller
   and thinner than the neighbouring 15px B/I/U letterforms) */
export function IconSuperscript(props: IconProps) {
  return <FluentIcon name="TextSuperscript" size={props.size ?? 20} />
}

export function IconSubscript(props: IconProps) {
  return <FluentIcon name="TextSubscript" size={props.size ?? 20} />
}

export function IconHighlight(props: IconProps) {
  return (
    <Svg {...props} paint={1.4}>
      <path d="M3 10.5 9.5 4a1.4 1.4 0 0 1 2 0l0.5 0.5a1.4 1.4 0 0 1 0 2L5.5 13H3z" fill="none" />
      <path d="M2.2 13h4" />
    </Svg>
  )
}

/* ---------- shared shapes ---------- */

/** page outline used by many icons */
const PAGE = <path d="M4.92 3h4.62l1.93 1.93v8.09h-6.55z" />

function TextGlyph({
  x,
  y,
  s,
  children,
  bold,
}: {
  x: number
  y: number
  s: number
  children: string
  bold?: boolean
}) {
  return (
    <text
      x={x}
      y={y}
      fontSize={s}
      fill="currentColor"
      stroke="none"
      fontFamily="Segoe UI, sans-serif"
      fontWeight={bold ? 700 : 400}
    >
      {children}
    </text>
  )
}

/* ---------- clipboard (Home) ---------- */

export function IconPaste(props: IconProps) {
  return <FluentIcon name="ClipboardPaste" size={props.size ?? 20} />
}

const PASTE_BOARD = (
  <>
    <path d="M 5.43 12.11 H 3.93 C 3.23 12.11 2.67 11.54 2.67 10.84 V 4.53 C 2.67 3.83 3.23 3.26 3.93 3.26 H 4.88 M 11.51 5.16 V 4.53 C 11.51 3.83 10.94 3.26 10.25 3.26 H 9.3" />
    <rect x="5.19" y="2" width="3.79" height="1.89" rx="0.63" />
    <path d="M 12.14 5.16 H 6.46 C 5.76 5.16 5.19 5.72 5.19 6.42 V 12.74 C 5.19 13.43 5.76 14 6.46 14 H 12.14 C 12.84 14 13.4 13.43 13.4 12.74 V 6.42 C 13.4 5.72 12.84 5.16 12.14 5.16 Z" />
  </>
)

/** Keep Source Formatting: clipboard with a paintbrush */
export function IconPasteSource(props: IconProps) {
  return (
    <Svg {...props}>
      {PASTE_BOARD}
      <path d="M 11.6 6.9 L 8.6 9.9 M 8.6 9.9 C 7.6 9.9 7.1 10.6 7.1 11.7 C 7.9 11.9 9 11.6 9.2 10.5" />
    </Svg>
  )
}

/** Merge Formatting: clipboard with two arrows joining */
export function IconPasteMerge(props: IconProps) {
  return (
    <Svg {...props}>
      {PASTE_BOARD}
      <path d="M 7 7.2 L 9.3 9.5 L 7 11.8 M 11.6 7.2 L 9.3 9.5 L 11.6 11.8" />
    </Svg>
  )
}

/** Keep Text Only: clipboard with a plain A */
export function IconPasteText(props: IconProps) {
  return (
    <Svg {...props}>
      {PASTE_BOARD}
      <path d="M 7.2 12 L 9.3 7 L 11.4 12 M 7.9 10.4 H 10.7" />
    </Svg>
  )
}

export function IconCut(props: IconProps) {
  return <FluentIcon name="Cut" size={props.size ?? 20} />
}

export function IconCopy(props: IconProps) {
  return <FluentIcon name="Copy" size={props.size ?? 20} />
}

export function IconFormatPainter(props: IconProps) {
  return <FluentIcon name="PaintBrush" size={props.size ?? 20} />
}

/* ---------- Insert ---------- */

export function IconTable(props: IconProps) {
  return <FluentIcon name="Table" size={props.size ?? 20} />
}

export function IconPicture(props: IconProps) {
  return <FluentIcon name="Image" size={props.size ?? 20} />
}

export function IconRemoveBg(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.02" y="3.85" width="9.96" height="8.3" rx="0.66" strokeDasharray="2.2 1.6" />
      <circle cx="8" cy="6.92" r="1.41" />
      <path d="M 5.43 12.15 c 0.33 -1.91 1.41 -2.9 2.57 -2.9 s 2.24 1 2.57 2.91" />
    </Svg>
  )
}

export function IconCrop(props: IconProps) {
  return <FluentIcon name="Crop" size={props.size ?? 20} />
}

export function IconRotateRight(props: IconProps) {
  return <FluentIcon name="ArrowRotateClockwise" size={props.size ?? 20} />
}

export function IconRotateLeft(props: IconProps) {
  return <FluentIcon name="ArrowRotateCounterclockwise" size={props.size ?? 20} />
}

export function IconFlipH(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M 8 2.6 v 10.8" strokeDasharray="1.7 1.5" />
      <path d="M 6 5.2 L 2.6 8 L 6 10.8 Z" />
      <path d="M 10 5.2 L 13.4 8 L 10 10.8 Z" fill="currentColor" />
    </Svg>
  )
}

export function IconFlipV(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M 2.6 8 h 10.8" strokeDasharray="1.7 1.5" />
      <path d="M 5.2 6 L 8 2.6 L 10.8 6 Z" />
      <path d="M 5.2 10 L 8 13.4 L 10.8 10 Z" fill="currentColor" />
    </Svg>
  )
}

export function IconReplacePicture(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.87" y="6.03" width="7.11" height="6.32" rx="0.63" />
      <circle cx="4.92" cy="8" r="0.71" />
      <path d="M 3.26 11.79 l 2.13 -2.13 1.5 1.5 1.11 -1.11 1.42 1.42" />
      <path d="M 9.19 3.73 h 3.63 m 0 0 -1.34 -1.26 m 1.34 1.26 -1.34 1.26" />
    </Svg>
  )
}

export function IconChart(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M 3.02 3.02 v 9.96 h 9.96" />
      <rect x="5.09" y="8" width="1.83" height="3.32" fill="currentColor" stroke="none" />
      <rect x="8" y="5.51" width="1.83" height="5.81" fill="currentColor" stroke="none" />
      <rect x="10.91" y="6.75" width="1.83" height="4.57" fill="currentColor" stroke="none" />
    </Svg>
  )
}

export function IconShapes(props: IconProps) {
  return <FluentIcon name="Shapes" size={props.size ?? 20} />
}

export function IconSearch(props: IconProps) {
  return <FluentIcon name="Search" size={props.size ?? 20} />
}

export function IconLink(props: IconProps) {
  return <FluentIcon name="Link" size={props.size ?? 20} />
}

export function IconComment(props: IconProps) {
  return <FluentIcon name="Comment" size={props.size ?? 20} />
}

export function IconCommentPrev(props: IconProps) {
  return <FluentIcon name="CommentArrowLeft" size={props.size ?? 20} />
}

export function IconCommentNext(props: IconProps) {
  return <FluentIcon name="CommentArrowRight" size={props.size ?? 20} />
}

export function IconComments(props: IconProps) {
  return <FluentIcon name="CommentMultiple" size={props.size ?? 20} />
}

export function IconPageBreak(props: IconProps) {
  return <FluentIcon name="DocumentPageBreak" size={props.size ?? 20} />
}

export function IconHeader(props: IconProps) {
  return <FluentIcon name="DocumentHeader" size={props.size ?? 20} />
}

export function IconFooter(props: IconProps) {
  return <FluentIcon name="DocumentFooter" size={props.size ?? 20} />
}

export function IconPageNumber(props: IconProps) {
  return <FluentIcon name="NumberSymbol" size={props.size ?? 20} />
}

export function IconSymbol(props: IconProps) {
  return (
    <Svg {...props}>
      <TextGlyph x={3.2} y={13} s={13}>
        Ω
      </TextGlyph>
    </Svg>
  )
}

export function IconEquation(props: IconProps) {
  return <FluentIcon name="MathSymbols" size={props.size ?? 20} />
}

/* ---------- Table Design / Layout ---------- */

export function IconTableDelete(props: IconProps) {
  return <FluentIcon name="TableDelete" size={props.size ?? 20} />
}

export function IconAutoFit(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.1" y="4" width="9.8" height="8" rx="0.65" />
      <path d="M 6.35 4 v 8 M 9.65 4 v 8 M 3.1 8 h 9.8" strokeWidth="1" />
      <path d="M 1.35 8 h 2.6 M 1.35 8 l 1 -1 M 1.35 8 l 1 1" />
      <path d="M 14.65 8 h -2.6 M 14.65 8 l -1 -1 M 14.65 8 l -1 1" />
    </Svg>
  )
}

export function IconRepeatHeader(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="3.45" width="8.8" height="9.1" rx="0.65" />
      <path d="M 3 6.2 h 8.8 M 3 9.35 h 8.8 M 7.4 3.45 v 9.1" strokeWidth="1" />
      <path d="M 3.6 4.8 h 7.6" strokeWidth="1.5" />
      <path d="M 11.35 10.15 a 2.15 2.15 0 1 1 -0.5 2.25" />
      <path d="m 10.2 10.15 1.3 -0.05 -0.35 1.22" />
    </Svg>
  )
}

export function IconTableProperties(props: IconProps) {
  return <FluentIcon name="TableSettings" size={props.size ?? 20} />
}

export function IconRowInsertAbove(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M 8 6.18 V 2.98 M 6.63 4.35 8 2.98 l 1.37 1.37" />
      <rect x="3.44" y="7.62" width="9.12" height="5.32" rx="0.61" />
      <path d="M 3.44 10.28 h 9.12 M 8 7.62 v 5.32" strokeWidth="1" />
    </Svg>
  )
}

export function IconRowInsertBelow(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.44" y="3.06" width="9.12" height="5.32" rx="0.61" />
      <path d="M 3.44 5.72 h 9.12 M 8 3.06 v 5.32" strokeWidth="1" />
      <path d="M 8 9.82 v 3.19 M 6.63 11.65 8 13.02 l 1.37 -1.37" />
    </Svg>
  )
}

export function IconColInsertLeft(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M 6.18 8 H 2.98 M 4.35 6.63 2.98 8 l 1.37 1.37" />
      <rect x="7.62" y="3.44" width="5.32" height="9.12" rx="0.61" />
      <path d="M 10.28 3.44 v 9.12 M 7.62 8 h 5.32" strokeWidth="1" />
    </Svg>
  )
}

export function IconColInsertRight(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.06" y="3.44" width="5.32" height="9.12" rx="0.61" />
      <path d="M 5.72 3.44 v 9.12 M 3.06 8 h 5.32" strokeWidth="1" />
      <path d="M 9.82 8 h 3.19 M 11.65 6.63 13.02 8 l -1.37 1.37" />
    </Svg>
  )
}

export function IconMergeCells(props: IconProps) {
  return <FluentIcon name="TableMergeCells" size={props.size ?? 20} />
}

export function IconSplitCells(props: IconProps) {
  return <FluentIcon name="TableCellsSplit" size={props.size ?? 20} />
}

export function IconRowDelete(props: IconProps) {
  return <FluentIcon name="TableDeleteRow" size={props.size ?? 20} />
}

export function IconColDelete(props: IconProps) {
  return <FluentIcon name="TableDeleteColumn" size={props.size ?? 20} />
}

export function IconCellAlignTop(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.02" y="3.44" width="9.96" height="9.13" rx="0.66" />
      <path d="M 5.1 5.68 h 5.81 M 5.1 7.5 h 3.74" />
    </Svg>
  )
}

export function IconCellAlignMiddle(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.02" y="3.44" width="9.96" height="9.13" rx="0.66" />
      <path d="M 5.1 7.09 h 5.81 M 5.1 8.91 h 3.74" />
    </Svg>
  )
}

export function IconCellAlignBottom(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.02" y="3.44" width="9.96" height="9.13" rx="0.66" />
      <path d="M 5.1 8.5 h 5.81 M 5.1 10.32 h 3.74" />
    </Svg>
  )
}

export function IconBorderAll(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.02" y="3.02" width="9.96" height="9.96" rx="0.42" />
      <path d="M 3.02 8 h 9.96 M 8 3.02 v 9.96" />
    </Svg>
  )
}

export function IconBorderOuter(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.02" y="3.02" width="9.96" height="9.96" rx="0.42" />
      <path
        d="M 3.02 8 h 9.96 M 8 3.02 v 9.96"
        strokeWidth="1"
        strokeDasharray="1.5 1.7"
        opacity="0.55"
      />
    </Svg>
  )
}

export function IconBorderInner(props: IconProps) {
  return (
    <Svg {...props}>
      <rect
        x="3.02"
        y="3.02"
        width="9.96"
        height="9.96"
        rx="0.42"
        strokeWidth="1"
        strokeDasharray="1.5 1.7"
        opacity="0.55"
      />
      <path d="M 3.02 8 h 9.96 M 8 3.02 v 9.96" />
    </Svg>
  )
}

export function IconBorderNone(props: IconProps) {
  return (
    <Svg {...props}>
      <rect
        x="3.02"
        y="3.02"
        width="9.96"
        height="9.96"
        rx="0.42"
        strokeWidth="1"
        strokeDasharray="1.5 1.7"
        opacity="0.55"
      />
      <path
        d="M 3.02 8 h 9.96 M 8 3.02 v 9.96"
        strokeWidth="1"
        strokeDasharray="1.5 1.7"
        opacity="0.55"
      />
    </Svg>
  )
}

function IconBorderDashedFrame() {
  return (
    <rect
      x="3.02"
      y="3.02"
      width="9.96"
      height="9.96"
      rx="0.42"
      strokeWidth="1"
      strokeDasharray="1.5 1.7"
      opacity="0.55"
    />
  )
}

export function IconBorderTop(props: IconProps) {
  return (
    <Svg {...props}>
      <IconBorderDashedFrame />
      <path d="M 3.02 3.02 h 9.96" />
    </Svg>
  )
}

export function IconBorderBottom(props: IconProps) {
  return (
    <Svg {...props}>
      <IconBorderDashedFrame />
      <path d="M 3.02 12.98 h 9.96" />
    </Svg>
  )
}

export function IconBorderLeft(props: IconProps) {
  return (
    <Svg {...props}>
      <IconBorderDashedFrame />
      <path d="M 3.02 3.02 v 9.96" />
    </Svg>
  )
}

export function IconBorderRight(props: IconProps) {
  return (
    <Svg {...props}>
      <IconBorderDashedFrame />
      <path d="M 12.98 3.02 v 9.96" />
    </Svg>
  )
}

export function IconBorderInsideH(props: IconProps) {
  return (
    <Svg {...props}>
      <IconBorderDashedFrame />
      <path d="M 3.02 8 h 9.96" />
    </Svg>
  )
}

export function IconBorderInsideV(props: IconProps) {
  return (
    <Svg {...props}>
      <IconBorderDashedFrame />
      <path d="M 8 3.02 v 9.96" />
    </Svg>
  )
}

export function IconBorderDiagonalDown(props: IconProps) {
  return (
    <Svg {...props}>
      <IconBorderDashedFrame />
      <path d="M 3.02 3.02 L 12.98 12.98" />
    </Svg>
  )
}

export function IconBorderDiagonalUp(props: IconProps) {
  return (
    <Svg {...props}>
      <IconBorderDashedFrame />
      <path d="M 3.02 12.98 L 12.98 3.02" />
    </Svg>
  )
}

/* ---------- Design ---------- */

export function IconTheme(props: IconProps) {
  return (
    <Svg {...props}>
      <TextGlyph x={1.5} y={11.5} s={11}>
        A
      </TextGlyph>
      <TextGlyph x={8.5} y={11.5} s={8}>
        a
      </TextGlyph>
      <path d="M2.5 13.8h11" strokeWidth="1" />
    </Svg>
  )
}

export function IconThemeFonts(props: IconProps) {
  return (
    <Svg {...props}>
      <TextGlyph x={2} y={12} s={11}>
        F
      </TextGlyph>
      <path d="M9.5 12 12 4.5 14.5 12M10.3 9.6h3.4" strokeWidth="1" />
    </Svg>
  )
}

export function IconThemeColors(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="4.89" cy="5.33" r="1.87" />
      <circle cx="11.11" cy="5.33" r="1.87" />
      <circle cx="4.89" cy="11.11" r="1.87" />
      <circle cx="11.11" cy="11.11" r="1.87" fill="currentColor" />
    </Svg>
  )
}

export function IconPageColor(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M 8.56 3.36 4.4 7.52 a 1.04 1.04 0 0 0 0 1.44 l 2.64 2.64 a 1.04 1.04 0 0 0 1.44 0 l 4.16 -4.16 z" />
      <path d="M 8.56 3.36 7.2 4.8" />
      <path
        d="M 12.48 10.08 s 1.12 1.36 1.12 2.16 a 1.12 1.12 0 0 1 -2.24 0 c 0 -0.8 1.12 -2.16 1.12 -2.16 z"
        fill="currentColor"
        stroke="none"
      />
    </Svg>
  )
}

export function IconWatermark(props: IconProps) {
  return (
    <Svg {...props}>
      {PAGE}
      <path d="M 5.84 10.7 10.16 5.69" strokeWidth="1" opacity="0.45" />
    </Svg>
  )
}

export function IconPageBorders(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.02" y="3.02" width="9.96" height="9.96" rx="0.66" />
      <rect x="5.01" y="5.01" width="5.98" height="5.98" />
    </Svg>
  )
}

/* ---------- Layout ---------- */

export function IconMargins(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="4.15" y="3" width="7.7" height="10.01" rx="0.62" />
      <rect x="5.84" y="4.69" width="4.31" height="6.62" strokeDasharray="1.6 1.4" />
    </Svg>
  )
}

export function IconOrientation(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.2" y="4.8" width="6" height="8" rx="0.64" />
      <rect x="6" y="7.6" width="7.2" height="5.2" rx="0.64" fill="var(--surface, #fff)" />
      <path d="M 10.4 3.36 a 4 4 0 0 1 2.4 2.08 M 12.8 3.6 v 2 h -2" strokeWidth="1" />
    </Svg>
  )
}

export function IconPageSize(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="4.15" y="3" width="7.7" height="10.01" rx="0.62" />
      <path
        d="M 6.08 8 h 3.85 M 8 6.08 v 3.85 M 7 7 6.08 6.08 m 3.85 0 -0.92 0.92 m 0 2.01 0.92 0.92 m -3.85 0 0.92 -0.92"
        strokeWidth="1"
      />
    </Svg>
  )
}

export function IconColumns(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M 2.99 3.45 h 4.1 M 2.99 5.73 h 4.1 M 2.99 8 h 4.1 M 2.99 10.27 h 4.1 M 2.99 12.55 h 4.1" />
      <path d="M 8.91 3.45 h 4.1 M 8.91 5.73 h 4.1 M 8.91 8 h 4.1 M 8.91 10.27 h 4.1 M 8.91 12.55 h 4.1" />
    </Svg>
  )
}

/* ---------- References ---------- */

export function IconToc(props: IconProps) {
  return (
    <Svg {...props}>
      {PAGE}
      <path d="M 6.08 5.69 h 3.85 M 7 7.46 h 2.93 M 7 9.23 h 2.93 M 6.08 11 h 3.85" />
    </Svg>
  )
}

export function IconRefresh(props: IconProps) {
  return <FluentIcon name="ArrowSync" size={props.size ?? 20} />
}

export function IconFootnote(props: IconProps) {
  return (
    <Svg {...props}>
      <TextGlyph x={1.5} y={12} s={9}>
        AB
      </TextGlyph>
      <TextGlyph x={11.5} y={8} s={7} bold>
        1
      </TextGlyph>
    </Svg>
  )
}

export function IconEndnote(props: IconProps) {
  return (
    <Svg {...props}>
      <TextGlyph x={1.5} y={12} s={9}>
        AB
      </TextGlyph>
      <TextGlyph x={11.3} y={8} s={7} bold>
        n
      </TextGlyph>
    </Svg>
  )
}

export function IconCitation(props: IconProps) {
  // drawn quote marks, not a font glyph: text quotes hug the ascender line, so
  // the old TextGlyph version floated small at the top of the canvas
  return (
    <Svg {...props}>
      <path
        d="M6.9 4.9c-2 .7-3.3 2.3-3.3 4.3 0 1.3.9 2.3 2.1 2.3s2.1-1 2.1-2.2c0-1.2-.8-2.1-1.9-2.1.3-.8 1-1.4 1.9-1.8z"
        fill="currentColor"
        stroke="none"
      />
      <path
        d="M12.9 4.9c-2 .7-3.3 2.3-3.3 4.3 0 1.3.9 2.3 2.1 2.3s2.1-1 2.1-2.2c0-1.2-.8-2.1-1.9-2.1.3-.8 1-1.4 1.9-1.8z"
        fill="currentColor"
        stroke="none"
      />
    </Svg>
  )
}

export function IconBook(props: IconProps) {
  return <FluentIcon name="BookOpen" size={props.size ?? 20} />
}

export function IconCaption(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M 3.02 5.1 h 7.06 L 12.98 8 l -2.9 2.91 H 3.02 z" />
      <circle cx="5.51" cy="8" r="0.75" fill="currentColor" stroke="none" />
    </Svg>
  )
}

export function IconIndex(props: IconProps) {
  return (
    <Svg {...props}>
      <TextGlyph x={1.8} y={6.5} s={6.5}>
        A
      </TextGlyph>
      <TextGlyph x={1.8} y={13.5} s={6.5}>
        B
      </TextGlyph>
      <path d="M8 4.5h6M8 8h6M8 11.5h6" />
    </Svg>
  )
}

/* ---------- Review ---------- */

export function IconWordCount(props: IconProps) {
  return <FluentIcon name="TextWordCount" size={props.size ?? 20} />
}

export function IconSpellcheck(props: IconProps) {
  return <FluentIcon name="TextGrammarCheckmark" size={props.size ?? 20} />
}

export function IconSparkle(props: IconProps) {
  return <FluentIcon name="Sparkle" size={props.size ?? 20} />
}

export function IconWand(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M 3.6 12.4 9.6 6.4" strokeWidth="1" />
      <path
        d="M 11.04 2.8 l 0.56 1.52 1.52 0.56 -1.52 0.56 -0.56 1.52 -0.56 -1.52 -1.52 -0.56 1.52 -0.56 z"
        fill="currentColor"
        stroke="none"
      />
      <path
        d="M 12.4 8.4 l 0.32 0.88 0.88 0.32 -0.88 0.32 -0.32 0.88 -0.32 -0.88 -0.88 -0.32 0.88 -0.32 z"
        fill="currentColor"
        stroke="none"
      />
    </Svg>
  )
}

export function IconTranslate(props: IconProps) {
  return <FluentIcon name="Translate" size={props.size ?? 20} />
}

export function IconTrackChanges(props: IconProps) {
  return (
    <Svg {...props}>
      {PAGE}
      <path d="M 6.08 6.08 h 3.85 M 6.08 8 h 2.31" />
      <path
        d="M 8.38 12 12.31 8.08 l 0.92 0.92 -3.93 3.93 -1.39 0.46 z"
        fill="var(--surface, #fff)"
      />
    </Svg>
  )
}

export function IconAccept(props: IconProps) {
  return <FluentIcon name="Checkmark" size={props.size ?? 20} />
}

export function IconReject(props: IconProps) {
  return <FluentIcon name="Dismiss" size={props.size ?? 20} />
}

export function IconCompare(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="4.15" width="4.24" height="7.7" rx="0.62" />
      <rect x="8.77" y="4.15" width="4.24" height="7.7" rx="0.62" />
      <path d="M 6.46 8 h 3.08 M 8.46 6.92 9.54 8 l -1.08 1.08" strokeWidth="1" />
    </Svg>
  )
}

export function IconLock(props: IconProps) {
  return <FluentIcon name="LockClosed" size={props.size ?? 20} />
}

export function IconKey(props: IconProps) {
  return <FluentIcon name="Key" size={props.size ?? 20} />
}

export function IconEye(props: IconProps) {
  return <FluentIcon name="Eye" size={props.size ?? 20} />
}

export function IconEyeOff(props: IconProps) {
  return <FluentIcon name="EyeOff" size={props.size ?? 20} />
}

export function IconAlert(props: IconProps) {
  return <FluentIcon name="Warning" size={props.size ?? 20} />
}

/* ---------- View ---------- */

function Magnifier({ children }: { children?: ReactNode }) {
  return (
    <>
      <circle cx="7.15" cy="7.15" r="4.08" />
      <path d="M 10.21 10.21 13.1 13.1" strokeWidth="1" />
      {children}
    </>
  )
}

export function IconZoom(props: IconProps) {
  return (
    <Svg {...props}>
      <Magnifier />
    </Svg>
  )
}

export function IconZoomOut(props: IconProps) {
  return <FluentIcon name="ZoomOut" size={props.size ?? 20} />
}

export function IconZoomIn(props: IconProps) {
  return <FluentIcon name="ZoomIn" size={props.size ?? 20} />
}

export function IconZoom100(props: IconProps) {
  return (
    <Svg {...props}>
      <Magnifier>
        <TextGlyph x={4.43} y={8.85} s={4.25} bold>
          1:1
        </TextGlyph>
      </Magnifier>
    </Svg>
  )
}

export function IconPageWidth(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.02" y="3.02" width="9.96" height="9.96" rx="0.66" />
      <path
        d="M 4.68 8 h 6.64 M 6.17 6.51 4.68 8 l 1.49 1.49 M 9.83 6.51 11.32 8 l -1.49 1.49"
        strokeWidth="1"
      />
    </Svg>
  )
}

export function IconWholePage(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="4.15" y="3" width="7.7" height="10.01" rx="0.62" />
      <path d="M 6.08 8 h 3.85 M 8 6.08 v 3.85" strokeWidth="1" />
    </Svg>
  )
}

export function IconMultiPage(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.2" y="3.5" width="5.2" height="9" rx="0.5" />
      <rect x="8.6" y="3.5" width="5.2" height="9" rx="0.5" />
      <path d="M 3.5 6 h 2.6 M 3.5 8 h 2.6 M 9.9 6 h 2.6 M 9.9 8 h 2.6" strokeWidth="0.8" />
    </Svg>
  )
}

export function IconAiPanel(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="3.76" width="10.01" height="8.47" rx="0.62" />
      <path d="M 9.39 3.76 v 8.47" />
      <path
        d="M 10.31 6.61 l 0.39 1 1 0.39 -1 0.39 -0.38 1 -0.38 -1 -1 -0.38 1 -0.38 z"
        fill="currentColor"
        stroke="none"
      />
    </Svg>
  )
}

export function IconMoon(props: IconProps) {
  return <FluentIcon name="WeatherMoon" size={props.size ?? 20} />
}

export function IconReadMode(props: IconProps) {
  return <IconBook {...props} />
}

export function IconOutlineView(props: IconProps) {
  return <FluentIcon name="TextBulletListTree" size={props.size ?? 20} />
}

export function IconRuler(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="6.08" width="10.01" height="3.85" rx="0.62" />
      <path
        d="M 5.31 6.08 v 1.54 M 7.23 6.08 v 2.31 M 9.16 6.08 v 1.54 M 11.08 6.08 v 2.31"
        strokeWidth="1"
      />
    </Svg>
  )
}

export function IconNavPane(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="3.76" width="10.01" height="8.47" rx="0.62" />
      <path d="M 6.46 3.76 v 8.47" />
      <path d="M 4 5.69 h 1.54 M 4 7.62 h 1.54 M 4 9.54 h 1.54" strokeWidth="1" />
    </Svg>
  )
}

export function IconSplit(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.02" y="3.02" width="9.96" height="9.96" rx="0.66" />
      <path d="M 3.02 8 h 9.96" strokeWidth="1" />
    </Svg>
  )
}

export function IconPrintLayout(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="4.54" y="3" width="6.93" height="10.01" rx="0.62" />
      <path
        d="M 6.08 5.31 h 3.85 M 6.08 7.23 h 3.85 M 6.08 9.16 h 3.85 M 6.08 11.08 h 2.31"
        strokeWidth="1"
      />
    </Svg>
  )
}

export function IconWebLayout(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="3.76" width="10.01" height="8.47" rx="0.62" />
      <path d="M 3 5.69 h 10.01" />
      <path d="M 4.54 7.62 h 6.93 M 4.54 9.16 h 6.93 M 4.54 10.7 h 4.62" strokeWidth="1" />
    </Svg>
  )
}

export function IconGridlines(props: IconProps) {
  return <FluentIcon name="Grid" size={props.size ?? 20} />
}

export function IconNewWindow(props: IconProps) {
  return <FluentIcon name="WindowNew" size={props.size ?? 20} />
}

export function IconArrangeAll(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="3.38" width="10.01" height="4" rx="0.62" />
      <rect x="3" y="8.62" width="10.01" height="4" rx="0.62" />
    </Svg>
  )
}

export function IconSwitchWindows(props: IconProps) {
  return <FluentIcon name="WindowMultiple" size={props.size ?? 20} />
}

export function IconPosition(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="3" width="10.01" height="10.01" rx="0.77" />
      <rect x="5.69" y="5.69" width="4.62" height="4.62" />
    </Svg>
  )
}

export function IconWrapText(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="5.69" width="4.62" height="4.62" />
      <path d="M 9.16 3.38 h 3.85 M 9.16 5.69 h 3.85 M 9.16 8 h 3.85 M 9.16 10.31 h 3.85 M 3 12.62 h 10.01 M 3 3.38 h 4.62" />
    </Svg>
  )
}

/** Shape Format Arrange ordering: one chevron = one step, two = all the way. */
export function IconBringForward(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M 5.69 5.69 8 3.38 10.31 5.69" />
      <rect x="3" y="8" width="10.01" height="4.62" rx="0.62" />
    </Svg>
  )
}

export function IconBringToFront(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M 5.69 6.46 8 4.15 10.31 6.46 M 5.69 3.38 8 1.08 10.31 3.38" />
      <rect x="3" y="9.23" width="10.01" height="3.38" rx="0.62" />
    </Svg>
  )
}

export function IconSendBackward(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="3.38" width="10.01" height="4.62" rx="0.62" />
      <path d="M 5.69 10.31 8 12.62 10.31 10.31" />
    </Svg>
  )
}

export function IconSendToBack(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="3.38" width="10.01" height="3.38" rx="0.62" />
      <path d="M 5.69 9.54 8 11.85 10.31 9.54 M 5.69 12.62 8 14.92 10.31 12.62" />
    </Svg>
  )
}

export function IconDoc(props: IconProps) {
  return <FluentIcon name="Document" size={props.size ?? 20} />
}

/* ---------- AI panel ---------- */

export function IconSend(props: IconProps) {
  return <FluentIcon name="Send" size={props.size ?? 20} />
}

export function IconStop(props: IconProps) {
  return <FluentIcon name="Stop" size={props.size ?? 20} />
}

export function IconGear(props: IconProps) {
  return <FluentIcon name="Settings" size={props.size ?? 20} />
}

/** collapse the left-docked AI panel: sheets-parity glyph (16-canvas, 1.2/1.3 stroke),
 *  self-contained so the shared Svg wrapper's pinned stroke doesn't alter its weight */
export function IconSidebarCollapse({ size = 20 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      aria-hidden
    >
      <rect x="1.5" y="2.5" width="13" height="11" rx="1" />
      <path d="M5.5 2.5v11" />
      <path d="M12.5 8H8.1M9.8 5.9 7.7 8l2.1 2.1" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  )
}

export function IconClock(props: IconProps) {
  return <FluentIcon name="Clock" size={props.size ?? 20} />
}

export function IconPaperclip(props: IconProps) {
  return <FluentIcon name="Attach" size={props.size ?? 20} />
}

export function IconNewChat(props: IconProps) {
  return <FluentIcon name="ChatAdd" size={props.size ?? 20} />
}

/* ---------- titlebar quick access ---------- */

export function IconSave(props: IconProps) {
  return <FluentIcon name="Save" size={props.size ?? 24} />
}

export function IconUndo(props: IconProps) {
  return <FluentIcon name="ArrowUndo" size={props.size ?? 24} className="ui-directional-icon" />
}

export function IconRedo(props: IconProps) {
  return <FluentIcon name="ArrowRedo" size={props.size ?? 24} className="ui-directional-icon" />
}

export function IconCursor(props: IconProps) {
  return <FluentIcon name="Cursor" size={props.size ?? 20} />
}

export function IconPen(props: IconProps) {
  return <FluentIcon name="Pen" size={props.size ?? 20} />
}

export function IconHighlighterPen(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M 5.68 9.4 10.6 4.47 a 1.21 1.21 0 0 1 1.77 0 l -0.84 -0.84 0.84 0.84 a 1.21 1.21 0 0 1 0 1.77 L 7.44 11.16 l -2.42 0.65 0.65 -2.42 Z" />
      <path d="M 3.35 13.58 h 9.3" strokeWidth="1" opacity="0.5" />
    </Svg>
  )
}

export function IconEraser(props: IconProps) {
  return <FluentIcon name="Eraser" size={props.size ?? 20} />
}

export function IconTextBox(props: IconProps) {
  return <FluentIcon name="Textbox" size={props.size ?? 20} />
}

export function IconWordArt(props: IconProps) {
  return (
    <Svg {...props}>
      {/* stylized A with gradient effect hint */}
      <path d="M8 3 3.5 13h2.3l1-2.5h2.4l1 2.5h2.3L8 3Z" />
      <path d="M5.6 9.2h4.8" />
    </Svg>
  )
}

export function IconPencil(props: IconProps) {
  return <FluentIcon name="Edit" size={props.size ?? 20} />
}

export function IconTrash(props: IconProps) {
  return <FluentIcon name="Delete" size={props.size ?? 20} />
}

/** Thin dropdown chevron replacing the ▾ text glyph (same path as the slides ribbon's RbCaret);
 *  1.5 stroke on a 24 viewBox keeps the 1 : 16 stroke : canvas ratio. */
export function IconCaret({ size = 10 }: IconProps) {
  return <FluentIcon name="ChevronDown" size={size} className="rb-caret-svg" />
}

export function IconPalette(props: IconProps) {
  return <FluentIcon name="Color" size={props.size ?? 20} />
}

export function IconSort(props: IconProps) {
  return <FluentIcon name="ArrowSort" size={props.size ?? 20} />
}

export function IconPilcrow(props: IconProps) {
  return <FluentIcon name="TextParagraph" size={props.size ?? 20} />
}

export function IconShading(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.99" y="3.44" width="10.01" height="9.54" rx="0.46" />
      <path
        d="M 2.99 7.7 7.25 3.44 M 2.99 11.9 11.45 3.44 M 5.5 12.98 13 5.48 M 9.2 12.98 13 9.18"
        opacity="0.55"
      />
    </Svg>
  )
}

export function IconCheck(props: IconProps) {
  return <FluentIcon name="Checkmark" size={props.size ?? 20} />
}

export function IconCheckbox(props: IconProps) {
  return <FluentIcon name="CheckboxUnchecked" size={props.size ?? 20} />
}

export function IconCheckboxChecked(props: IconProps) {
  return <FluentIcon name="CheckboxChecked" size={props.size ?? 20} />
}

/** Word's Styles Pane glyph: a pane with an "A" beside a list */
export function IconStylesPane(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2" y="2.5" width="12" height="11" rx="1" />
      <path d="M 4 10.6 5.9 5.6 7.8 10.6 M 4.7 9 7.1 9" />
      <path d="M 9.6 6 12.2 6 M 9.6 8.2 12.2 8.2 M 9.6 10.4 12.2 10.4" />
    </Svg>
  )
}

export function IconClose(props: IconProps) {
  return <FluentIcon name="Dismiss" size={props.size ?? 20} />
}

/** Nawa brand mark (dark tile, white bars, orange diagonal), inline so it renders
 * crisply at device resolution instead of going through <img> rasterization */
export function NawaMark({ size = 30 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
    >
      <rect x="16" y="16" width="480" height="480" rx="112" fill="#141414" />
      <rect x="128" y="128" width="64" height="256" fill="#ffffff" />
      <rect x="320" y="128" width="64" height="256" fill="#ffffff" />
      <path d="M128 128 L192 128 L384 320 L384 384 L320 384 L128 192 Z" fill="#e8663f" />
    </svg>
  )
}

export function IconReplace(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M 2.5 6 2.5 3.5 7 3.5" />
      <path d="M 5.3 1.9 7 3.5 5.3 5.1" />
      <path d="M 13.5 10 13.5 12.5 9 12.5" />
      <path d="M 10.7 14.1 9 12.5 10.7 10.9" />
      <rect x="8.5" y="2" width="5" height="5" rx="0.8" />
      <rect x="2.5" y="9" width="5" height="5" rx="0.8" />
    </Svg>
  )
}

export function IconSelectAll(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.5" y="2.5" width="11" height="11" rx="1" strokeDasharray="2 1.4" />
      <path d="M 5 8.2 7 10.2 11 6.2" />
    </Svg>
  )
}

export function IconMail(props: IconProps) {
  return <FluentIcon name="Mail" size={props.size ?? 20} />
}

export function IconMergeField(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M 6.4 4.2 3.6 8l2.8 3.8" />
      <path d="M 11.2 4.2 14 8l-2.8 3.8" />
    </Svg>
  )
}

export function IconChevronLeft(props: IconProps) {
  return <FluentIcon name="ChevronLeft" size={props.size ?? 20} />
}

export function IconChevronRight(props: IconProps) {
  return <FluentIcon name="ChevronRight" size={props.size ?? 20} />
}
