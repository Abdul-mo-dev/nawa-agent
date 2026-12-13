import type { ReactNode } from 'react'
import type { Lang } from '@nawa/i18n'
import { ChatComposerMenu } from './ChatComposerMenu'
import './source-status.css'

export const SOURCE_LABELS = {
  en: {
    sources: 'Sources',
    unchecked: 'Unchecked',
    current: 'Current',
    changed: 'Changed',
    unavailable: 'Unavailable',
    recheck: 'Recheck sources',
    checked: 'Checked',
    details: 'Source details',
    historical: 'Earlier source version',
    verified: 'Verified when answered',
    locate: 'Locate source',
    saved: 'Saved file',
    search: 'Search',
    analysis: 'Analysis',
    updates: 'Automatic updates',
  },
  ja: {
    sources: '参照元',
    unchecked: '未確認',
    current: '最新',
    changed: '変更あり',
    unavailable: '利用不可',
    recheck: '参照元を再確認',
    checked: '確認日時',
    details: '参照元の詳細',
    historical: '以前の参照元バージョン',
    verified: '回答時に確認済み',
    locate: '参照元を指定',
    saved: '保存済みファイル',
    search: '検索',
    analysis: '分析',
    updates: '自動更新',
  },
  ar: {
    sources: 'المصادر',
    unchecked: 'لم يتم التحقق',
    current: 'محدّث',
    changed: 'تغيّر',
    unavailable: 'غير متاح',
    recheck: 'إعادة التحقق من المصادر',
    checked: 'وقت التحقق',
    details: 'تفاصيل المصدر',
    historical: 'إصدار سابق من المصدر',
    verified: 'تم التحقق عند الإجابة',
    locate: 'تحديد موقع المصدر',
    saved: 'الملف المحفوظ',
    search: 'البحث',
    analysis: 'التحليل',
    updates: 'التحديثات التلقائية',
  },
} satisfies Record<Lang, Record<string, string>>

export function SourceStatusDetails({
  lang,
  summary,
  children,
  onOpen,
}: {
  lang: Lang
  summary?: string
  children: ReactNode
  onOpen?(): void
}) {
  const labels = SOURCE_LABELS[lang]
  return (
    <details
      className="chat-source-status"
      onToggle={(event) => {
        if (event.currentTarget.open) onOpen?.()
      }}
    >
      <summary title={labels.details}>
        <svg
          width="13"
          height="13"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          aria-hidden="true"
        >
          <circle cx="8" cy="8" r="6" />
          <path d="M8 7v4M8 4.5v1" />
        </svg>
        <span>{summary ?? labels.sources}</span>
      </summary>
      <div className="chat-source-status-body">{children}</div>
    </details>
  )
}

export function SourceStatusMenu({
  lang,
  compactSummary,
  summary,
  children,
  onOpen,
}: {
  lang: Lang
  summary?: string
  compactSummary?: string
  children: ReactNode | ((close: () => void) => ReactNode)
  onOpen?(): void
}) {
  const labels = SOURCE_LABELS[lang]
  return (
    <ChatComposerMenu
      lang={lang}
      label={labels.details}
      summary={summary ?? labels.sources}
      compactSummary={compactSummary}
      className="chat-source-menu"
      buttonClassName="chat-source-menu-button"
      panelClassName="chat-source-status-body chat-source-status-menu"
      onOpen={onOpen}
      icon={
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path
            d="m8 2 6 3-6 3-6-3ZM2 8l6 3 6-3M2 11l6 3 6-3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      }
    >
      {children}
    </ChatComposerMenu>
  )
}

export function sourceStateLabel(state: string | undefined, lang: Lang): string {
  if (!state) return SOURCE_LABELS[lang].unchecked
  const labels: Record<string, [string, string, string]> = {
    'not-indexed': ['Not indexed', '未索引', 'غير مفهرس'],
    embedding: ['Indexing', '索引作成中', 'جارٍ الفهرسة'],
    embedded: ['Indexed for file chat', 'ファイルチャットの索引あり', 'مفهرس لمحادثة الملف'],
    stale: ['Needs updating', '更新が必要', 'يحتاج إلى تحديث'],
    failed: ['Failed', '失敗', 'فشل'],
    unavailable: ['Source unavailable', '参照元を利用できません', 'المصدر غير متاح'],
    'not-imported': ['Not prepared', '未準備', 'غير مجهّز'],
    importing: ['Preparing tables', '表を準備中', 'جارٍ تجهيز الجداول'],
    'needs-review': ['Needs table review', '表の確認が必要', 'تحتاج الجداول إلى مراجعة'],
    ready: ['Ready for analysis', '分析可能', 'جاهز للتحليل'],
    changed: ['Source changed', '参照元に変更あり', 'تغيّر المصدر'],
    unsupported: ['Unavailable for this format', 'この形式は未対応', 'غير متاح لهذا التنسيق'],
    idle: ['Watching for changes', '変更を監視中', 'مراقبة التغييرات'],
    'not-enrolled': ['Automatic updates off', '自動更新は無効', 'التحديثات التلقائية غير مفعّلة'],
    paused: ['Paused', '一時停止中', 'متوقف مؤقتًا'],
    retrying: ['Waiting to retry', '再試行待ち', 'بانتظار إعادة المحاولة'],
    'waiting-for-save': ['Waiting for saves to finish', '保存の完了待ち', 'بانتظار اكتمال الحفظ'],
    running: ['Updating', '更新中', 'جارٍ التحديث'],
    'reconciling-source': [
      'Following source move',
      '参照元の移動を反映中',
      'جارٍ متابعة نقل المصدر',
    ],
  }
  return labels[state]?.[lang === 'en' ? 0 : lang === 'ja' ? 1 : 2] ?? state
}
