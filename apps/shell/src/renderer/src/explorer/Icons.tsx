import { FluentIcon } from '@nawa/ui'
import nawaLogoMark from '../assets/nawa-logo-mark.png'
import nawaLogoWide from '../assets/nawa-logo-wide.png'
import type { CSSProperties } from 'react'

const fluentExplorerIcons = {
  computer: 'Desktop',
  home: 'Home',
  recent: 'History',
  calendar: 'Calendar',
  star: 'Star',
  plus: 'Add',
  createAgent: 'AddCircle',
  minus: 'Subtract',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  up: 'ArrowUp',
  refresh: 'ArrowSync',
  search: 'Search',
  chevron: 'ChevronRight',
  down: 'ChevronDown',
  close: 'Dismiss',
  list: 'TextBulletListLtr',
  grid: 'Grid',
  sort: 'ArrowSort',
  info: 'Info',
  sparkles: 'Sparkle',
  settings: 'Settings',
  trash: 'Delete',
  archive: 'Archive',
  code: 'Code',
  rename: 'Edit',
  copy: 'Copy',
  cut: 'Cut',
  paste: 'ClipboardPaste',
  open: 'Open',
  menu: 'Navigation',
  pane: 'PanelLeft',
  check: 'Checkmark',
  more: 'MoreHorizontal',
  folder: 'Folder',
  folderAdd: 'FolderAdd',
  fileOpen: 'Document',
  reveal: 'FolderOpen',
  chat: 'Chat',
  help: 'QuestionCircle',
  activity: 'Pulse',
  library: 'Library',
  table: 'Table',
  files: 'DocumentMultiple',
  expand: 'FullScreenMaximize',
  restore: 'FullScreenMinimize',
  download: 'ArrowDownload',
  index: 'DocumentSearch',
  embedding: 'BrainCircuit',
} as const
export type IconName = keyof typeof fluentExplorerIcons

export function Icon({
  name,
  size = 18,
  className = '',
}: {
  name: IconName
  size?: number
  className?: string
}) {
  return (
    <FluentIcon
      name={fluentExplorerIcons[name]}
      size={size}
      className={`ex-icon ${['left', 'right', 'chevron', 'pane', 'list', 'sort'].includes(name) ? 'ex-directional-icon' : ''} ${className}`}
      data-icon={name}
    />
  )
}

export function FolderGlyph({ size = 22, open = false }: { size?: number; open?: boolean }) {
  return (
    <svg
      className="ex-folder-glyph"
      width={size}
      height={size}
      viewBox="0 0 32 28"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M2 5a3 3 0 0 1 3-3h7l3 3h12a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3Z"
        fill="var(--ex-folder-back)"
      />
      <path d="M4 8h24v12H4Z" fill="var(--ex-folder-paper)" />
      <path
        d={
          open
            ? 'M5 11h25l-4 12a3 3 0 0 1-3 2H3Z'
            : 'M2 11a3 3 0 0 1 3-3h7l3 3h15v11a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3Z'
        }
        fill="var(--ex-folder-front)"
      />
      <path d="M5 24h21" stroke="var(--ex-folder-back)" strokeLinecap="round" />
    </svg>
  )
}
export function DocumentIcon({
  ext = '',
  size = 26,
  showExtension = false,
}: {
  ext?: string
  size?: number
  showExtension?: boolean
}) {
  const e = ext.toLowerCase()
  const family = /^(docx?|docm|dotx?|odt|rtf)$/.test(e)
    ? 'word'
    : /^(xlsx?|xltx|xltm|xlsm|xlsb|csv|tsv|ods)$/.test(e)
      ? 'sheet'
      : /^(pptx?|ppsx?|potx?|odp)$/.test(e)
        ? 'slide'
        : e === 'pdf'
          ? 'pdf'
          : /^(md|markdown)$/.test(e)
            ? 'markdown'
            : /^(html?|json|xml|js|ts|css)$/.test(e)
              ? 'code'
              : 'other'
  const familyMark = {
    word: 'W',
    sheet: 'X',
    slide: 'P',
    pdf: 'PDF',
    markdown: 'M↓',
    code: '</>',
    other: e.slice(0, 3).toUpperCase() || 'TXT',
  }[family]
  const mark = showExtension && e ? e.slice(0, 8).toUpperCase() : familyMark
  return (
    <svg
      className={`ex-document-icon ex-file-${family}`}
      style={{ '--ex-file-color': `var(--ex-${family})` } as CSSProperties}
      width={size}
      height={size}
      viewBox="0 0 32 36"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M8 1h14l8 8v24a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2Z"
        fill="var(--ex-paper)"
        stroke="var(--border-strong)"
      />
      <path
        d="M22 1v8h8"
        fill="var(--ex-paper-fold)"
        stroke="var(--border-strong)"
        strokeLinejoin="round"
      />
      <path
        d="M14 15h10M14 20h10M14 25h10"
        stroke="var(--ex-file-color)"
        strokeOpacity=".32"
        strokeWidth="1.5"
      />
      <rect x="1" y="13" width="21" height="18" rx="2.5" fill="var(--ex-file-color)" />
      <text
        x="11.5"
        y="25.5"
        textAnchor="middle"
        fill="var(--ex-mark)"
        fontFamily="Segoe UI, Arial, sans-serif"
        fontWeight="650"
        fontSize={mark.length > 2 ? '7.5' : '12'}
        textLength={mark.length > 4 ? 18 : undefined}
        lengthAdjust={mark.length > 4 ? 'spacingAndGlyphs' : undefined}
      >
        {mark}
      </text>
    </svg>
  )
}

/**
 * Nawa brand logo for the workspace sidebar: wide wordmark when expanded, N mark when collapsed.
 * Both images stay mounted and decoded so collapsing the sidebar never flashes an empty frame.
 */
export function NawaBrandLogo({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <>
      <img
        className={`nawa-brand-logo is-wide${collapsed ? ' is-inactive' : ' nawa-icon'}`}
        src={nawaLogoWide}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
      <img
        className={`nawa-brand-logo is-mark${collapsed ? ' nawa-icon' : ' is-inactive'}`}
        src={nawaLogoMark}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
    </>
  )
}
