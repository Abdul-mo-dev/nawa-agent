import type { Lang } from '@nawa/i18n'
import './document-title.css'

const labels = {
  en: { untitled: 'Untitled', unsaved: 'Unsaved changes' },
  ja: { untitled: '無題', unsaved: '未保存の変更' },
  ar: { untitled: 'بدون عنوان', unsaved: 'تغييرات غير محفوظة' },
} satisfies Record<Lang, { untitled: string; unsaved: string }>

/** The document identity stays beside Save, inside its own editor ribbon. */
export function DocumentTitle({
  name,
  path,
  dirty = false,
  lang,
}: {
  name?: string | null | undefined
  path?: string | null | undefined
  dirty?: boolean | undefined
  lang: Lang
}) {
  const text = labels[lang]
  const title = name || text.untitled
  return (
    <span className="nawa-document-title" title={path || title} data-dirty={dirty || undefined}>
      <bdi className="nawa-document-title-name">{title}</bdi>
      {dirty && (
        <span className="nawa-document-title-dirty" role="img" aria-label={text.unsaved}>
          *
        </span>
      )}
    </span>
  )
}
