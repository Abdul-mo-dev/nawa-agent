import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Lang } from '@nawa/i18n'
import { CHAT_SKILL_LIMITS, snapshotAttachedSkills, type AgentRunOptions } from '@nawa/agent-core'
import type { ChatSkillSummary } from '@nawa/agent-core/chat-skills-api'
import { ChatComposerMenu } from './ChatComposerMenu'
import './chat-skills.css'

const labels = {
  en: {
    title: 'Skills',
    search: 'Search imported skills',
    office: 'Office skills',
    empty: 'No imported skills yet.',
    noMatch: 'No matching skills.',
    file: 'Import skill file…',
    folder: 'Import skill folder…',
    remove: 'Remove skill',
    detach: 'Detach skill',
    loading: 'Loading skills…',
    limit: 'Attach at most four skills.',
    unavailable: 'Selected skills are unavailable.',
    hint: 'Selected skills apply to this message using the tools available in this chat.',
  },
  ja: {
    title: 'スキル',
    search: 'インポート済みスキルを検索',
    office: 'オフィス用スキル',
    empty: 'インポート済みスキルはありません。',
    noMatch: '一致するスキルはありません。',
    file: 'スキルファイルをインポート…',
    folder: 'スキルフォルダーをインポート…',
    remove: 'スキルを削除',
    detach: 'スキルを外す',
    loading: 'スキルを読み込み中…',
    limit: '添付できるスキルは4つまでです。',
    unavailable: '選択したスキルは利用できません。',
    hint: '選択したスキルは、このチャットで利用できるツールを使い、このメッセージに適用されます。',
  },
  ar: {
    title: 'المهارات',
    search: 'البحث في المهارات المستوردة',
    office: 'مهارات المكتب',
    empty: 'لا توجد مهارات مستوردة بعد.',
    noMatch: 'لا توجد مهارات مطابقة.',
    file: 'استيراد ملف مهارة…',
    folder: 'استيراد مجلد مهارة…',
    remove: 'إزالة المهارة',
    detach: 'إلغاء إرفاق المهارة',
    loading: 'جارٍ تحميل المهارات…',
    limit: 'يمكن إرفاق أربع مهارات كحد أقصى.',
    unavailable: 'المهارات المحددة غير متاحة.',
    hint: 'تُطبّق المهارات المحددة على هذه الرسالة باستخدام الأدوات المتاحة في هذه المحادثة.',
  },
} as const

export function useChatSkills(resetKey?: string | number | null) {
  const [available, setAvailable] = useState(false)
  const [selected, setSelected] = useState<readonly string[]>([])
  const ref = useRef(selected)
  ref.current = selected
  const set = (ids: readonly string[]) => {
    ref.current = ids
    setSelected(ids)
  }
  const reset = () => set([])
  useEffect(() => {
    ref.current = []
    setSelected([])
  }, [resetKey]) // A different document cannot inherit draft skills.
  useEffect(() => {
    let alive = true
    void window.nawaChatSkills
      ?.available()
      .then((value) => {
        if (alive) setAvailable(value)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  return {
    available,
    selected,
    reset,
    capture: () => [...ref.current],
    consume: (ids: readonly string[]) => set(ref.current.filter((id) => !ids.includes(id))),
    toggle: (id: string) => {
      if (ref.current.includes(id)) set(ref.current.filter((value) => value !== id))
      else if (ref.current.length < CHAT_SKILL_LIMITS.count) set([...ref.current, id])
    },
    prepare: prepareChatSkills,
  }
}
export type ChatSkillsDraft = ReturnType<typeof useChatSkills>

export function ChatSkillChips({
  ids,
  lang,
  onRemove,
}: {
  ids: readonly string[]
  lang: Lang
  onRemove?: (id: string) => void
}): ReactNode {
  if (!ids.length) return null
  const t = labels[lang]
  return (
    <div className="chat-skill-chips" aria-label={t.title}>
      {ids.map((id) => (
        <span className="chat-skill-chip" key={id}>
          <span title={id}>{id}</span>
          {onRemove && (
            <button type="button" aria-label={`${t.detach}: ${id}`} onClick={() => onRemove(id)}>
              ×
            </button>
          )}
        </span>
      ))}
    </div>
  )
}

export function ChatSkillsMenu({
  draft,
  lang,
  disabled = false,
}: {
  draft: ChatSkillsDraft
  lang: Lang
  disabled?: boolean
}): ReactNode {
  const t = labels[lang]
  const [entries, setEntries] = useState<ChatSkillSummary[] | null>(null)
  const [query, setQuery] = useState('')
  const [office, setOffice] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  useEffect(
    () => () => {
      generation.current++
    },
    [],
  )
  const refresh = async () => {
    const version = ++generation.current
    setError('')
    setEntries(null)
    try {
      const list = await window.nawaChatSkills!.list()
      if (version === generation.current) setEntries(list)
    } catch (reason) {
      if (version === generation.current) {
        setError(String(reason))
        setEntries([])
      }
    }
  }
  const action = async (run: () => Promise<unknown>) => {
    if (working) return
    setWorking(true)
    setError('')
    try {
      await run()
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setWorking(false)
    }
  }
  if (!draft.available) return null
  const shown = entries?.filter(
    (entry) =>
      (!office || entry.relevant) &&
      `${entry.name} ${entry.description}`.toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <ChatComposerMenu
      lang={lang}
      disabled={disabled}
      label={t.title}
      summary={draft.selected.length ? `${t.title} (${draft.selected.length})` : t.title}
      className="chat-skills-control"
      panelClassName="chat-skills-menu"
      onOpen={() => void refresh()}
      icon={
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path d="M3 2h7l3 3v9H3zM9 2v4h4M5 8h6M5 11h4" />
        </svg>
      }
    >
      <div className="chat-skills-heading">{t.title}</div>
      <input
        className="chat-skills-search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        aria-label={t.search}
        placeholder={t.search}
      />
      <button
        type="button"
        className="chat-skills-filter"
        aria-pressed={office}
        onClick={() => setOffice((value) => !value)}
      >
        {t.office}
      </button>
      {error && (
        <div role="alert" className="chat-skills-error">
          {error}
        </div>
      )}
      <div className="chat-skills-list" role="group" aria-label={t.title}>
        {entries === null ? (
          <p>{t.loading}</p>
        ) : !shown?.length ? (
          <p>{entries.length ? t.noMatch : t.empty}</p>
        ) : (
          shown.map((entry) => (
            <div className="chat-skills-row" key={entry.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={draft.selected.includes(entry.id)}
                disabled={
                  disabled ||
                  working ||
                  (!draft.selected.includes(entry.id) && draft.selected.length >= 4)
                }
                onClick={() => draft.toggle(entry.id)}
                title={entry.description}
              >
                <span>{entry.name}</span>
                <small>{entry.description}</small>
              </button>
              <button
                type="button"
                className="chat-skills-remove"
                aria-label={`${t.remove}: ${entry.name}`}
                title={t.remove}
                disabled={disabled || working}
                onClick={() =>
                  void action(async () => {
                    await window.nawaChatSkills!.remove(entry.id)
                    draft.consume([entry.id])
                  })
                }
              >
                ×
              </button>
            </div>
          ))
        )}
      </div>
      <div className="chat-skills-import">
        <button
          type="button"
          disabled={disabled || working}
          onClick={() => void action(() => window.nawaChatSkills!.import('file'))}
        >
          {t.file}
        </button>
        <button
          type="button"
          disabled={disabled || working}
          onClick={() => void action(() => window.nawaChatSkills!.import('folder'))}
        >
          {t.folder}
        </button>
      </div>
      <p className="chat-skills-hint">{t.hint}</p>
    </ChatComposerMenu>
  )
}

export async function prepareChatSkills(ids: readonly string[]): Promise<AgentRunOptions> {
  try {
    if (!ids.length) return {}
    if (!window.nawaChatSkills) throw new Error('Selected skills are unavailable.')
    return { skills: [...snapshotAttachedSkills(await window.nawaChatSkills.resolve(ids))] }
  } catch (error) {
    return { preflightError: error instanceof Error ? error.message : String(error) }
  }
}

export function chatSkillModelRequired(lang: Lang): string {
  return lang === 'ja'
    ? '添付したスキルを使うにはチャットモデルを選択してください。'
    : lang === 'ar'
      ? 'اختر نموذج محادثة لاستخدام المهارات المرفقة.'
      : 'Choose a chat model to use attached skills.'
}
