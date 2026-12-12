import { useEffect, useRef, useState } from 'react'
import type { Lang } from '@nawa/i18n'
import { subscribeModelSettingsRefresh } from './model-settings-refresh'

interface ModelChoice {
  id: string
  name: string
  provider: string
  config: { model: string }
}
interface ModelSettings {
  chatModels?: ModelChoice[] | undefined
  defaultChatModelId?: string | undefined
}
export interface ChatModelPickerProps {
  loadSettings: () => Promise<ModelSettings>
  onChange: (id: string) => void
  /** Per-file/per-directory preference. Only the profile ID, never credentials, is stored here. */
  storageKey?: string
  initialId?: string
  disabled?: boolean
  translate?: (text: string) => string
  onOpenSettings?: (() => void | Promise<void>) | undefined
  lang?: Lang
  emptyHint?: string
  /** Short display names for a compact composer; full details remain in the tooltip. */
  compact?: boolean
}
const identity = (text: string) => text
const MODEL_LABELS: Record<Lang, Record<string, string>> = {
  en: {},
  ja: {
    'Chat model': 'チャットモデル',
    Default: '既定',
    'configured model': '設定済みモデル',
    'Default provider model': 'プロバイダーの既定モデル',
    'Removed model — choose another': '削除済みモデル — 別のモデルを選択',
    'This chat’s saved model was removed. Choose a model before sending.':
      'このチャットのモデルは削除されています。送信する前に別のモデルを選択してください。',
    'Add model profiles in Settings → AI model.': '設定のモデル画面でモデルを追加してください。',
  },
  ar: {
    'Chat model': 'نموذج المحادثة',
    Default: 'الافتراضي',
    'configured model': 'النموذج المُعدّ',
    'Default provider model': 'نموذج المزود الافتراضي',
    'Removed model — choose another': 'نموذج محذوف — اختر نموذجًا آخر',
    'This chat’s saved model was removed. Choose a model before sending.':
      'تم حذف النموذج المحفوظ لهذه المحادثة. اختر نموذجًا قبل الإرسال.',
    'Add model profiles in Settings → AI model.': 'أضف النماذج من صفحة النماذج في الإعدادات.',
  },
}
export function ChatModelPicker({
  loadSettings,
  onChange,
  storageKey,
  initialId = '',
  disabled = false,
  translate = identity,
  emptyHint,
  onOpenSettings,
  lang = 'en',
  compact = false,
}: ChatModelPickerProps) {
  const tr = (text: string) => {
    const translated = translate(text)
    return translated === text ? (MODEL_LABELS[lang][text] ?? text) : translated
  }
  const [models, setModels] = useState<ModelChoice[]>([])
  const [selected, setSelected] = useState(() => {
    try {
      return storageKey ? localStorage.getItem(storageKey) || '' : initialId
    } catch {
      return initialId
    }
  })
  const [defaultId, setDefaultId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const loadRef = useRef(loadSettings),
    changeRef = useRef(onChange),
    selectedRef = useRef(selected),
    disabledRef = useRef(disabled)
  loadRef.current = loadSettings
  changeRef.current = onChange
  disabledRef.current = disabled
  const refreshRef = useRef<() => void>(() => {})
  useEffect(() => {
    let alive = true,
      sequence = 0,
      restored = false
    const refresh = async () => {
      if (disabledRef.current) return
      const current = ++sequence
      try {
        const settings = await loadRef.current()
        if (!alive || current !== sequence || disabledRef.current) return
        const choices = settings.chatModels ?? []
        // Retain only display data in this component, not the fetched API keys.
        setModels(
          choices.map((m) => ({
            id: m.id,
            name: m.name,
            provider: m.provider,
            config: { model: m.config.model },
          })),
        )
        setDefaultId(settings.defaultChatModelId || '')
        let id = selectedRef.current
        if (!restored) {
          restored = true
          try {
            if (storageKey) id = localStorage.getItem(storageKey) || ''
          } catch {
            id = ''
          }
        }
        if (id && !choices.some((m) => m.id === id)) {
          setError('This chat’s saved model was removed. Choose a model before sending.')
          // Keep the missing ID: request resolution fails closed instead of changing providers silently.
        } else setError(null)
        selectedRef.current = id
        setSelected(id)
        changeRef.current(id)
      } catch (cause) {
        if (alive && current === sequence)
          setError(cause instanceof Error ? cause.message : String(cause))
      }
    }
    refreshRef.current = () => {
      void refresh()
    }
    void refresh()
    const unsubscribe = subscribeModelSettingsRefresh(refreshRef.current)
    return () => {
      alive = false
      sequence++
      unsubscribe()
    }
  }, [storageKey])
  const wasDisabled = useRef(disabled)
  const previousInitial = useRef(initialId)
  useEffect(() => {
    if (previousInitial.current === initialId) return
    previousInitial.current = initialId
    if (selectedRef.current === initialId) return
    selectedRef.current = initialId
    setSelected(initialId)
    setError(null)
    refreshRef.current()
  }, [initialId])
  useEffect(() => {
    if (wasDisabled.current && !disabled) refreshRef.current()
    wasDisabled.current = disabled
  }, [disabled])
  const modelLabel = (model: ModelChoice) =>
    `${model.name} · ${model.config.model} (${model.provider})`
  const defaultLabel = defaultId
    ? `${tr('Default')} · ${models.find((m) => m.id === defaultId)?.name || tr('configured model')}`
    : tr('Default provider model')
  const current = models.find((model) => model.id === selected)
  const selectedLabel = selected
    ? current
      ? modelLabel(current)
      : tr('Removed model — choose another')
    : defaultLabel
  return (
    <div className={`nawa-chat-model-control${compact ? ' is-compact' : ''}`}>
      <label className="nawa-chat-model-label">
        <select
          aria-label={tr('Chat model')}
          title={selectedLabel}
          value={selected}
          disabled={disabled}
          onFocus={() => refreshRef.current()}
          onChange={(event) => {
            const id = event.target.value
            selectedRef.current = id
            setSelected(id)
            setError(null)
            changeRef.current(id)
            try {
              if (storageKey) localStorage.setItem(storageKey, id)
            } catch {
              /* Preference storage is optional. */
            }
          }}
        >
          <option value="">{compact && !defaultId ? tr('Default') : defaultLabel}</option>
          {selected && !models.some((m) => m.id === selected) && (
            <option value={selected}>{tr('Removed model — choose another')}</option>
          )}
          {models.map((model) => (
            <option key={model.id} value={model.id}>
              {compact ? model.name : modelLabel(model)}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <span role="alert" className="nawa-chat-model-error">
          {tr(error)}
          {onOpenSettings && (
            <button
              type="button"
              className="nawa-model-settings-link"
              onClick={async () => {
                try {
                  await onOpenSettings()
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : String(cause))
                }
              }}
            >
              {{ en: 'AI & Models', ja: 'AI とモデル', ar: 'الذكاء الاصطناعي والنماذج' }[lang]}
            </button>
          )}
        </span>
      )}
      {!compact && !models.length && !error && (
        <span className="nawa-chat-model-hint">
          {emptyHint ?? tr('Add model profiles in Settings → AI model.')}
        </span>
      )}
    </div>
  )
}
