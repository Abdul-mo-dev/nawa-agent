import { ChatComposerMenu } from './ChatComposerMenu'
import { CHAT_LABELS } from './ChatMessageActions'
import { logChatFailure } from './chat-diagnostics'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  reasoningSelectionsFor,
  type AiReasoningSelection,
  type AiProviderConfig,
  type AiProviderId,
} from '@nawa/ai-provider/browser'
import type { Lang } from '@nawa/i18n'
import { subscribeModelSettingsRefresh } from './model-settings-refresh'

interface ModelChoice {
  id: string
  name: string
  provider: string
  config: Pick<AiProviderConfig, 'model' | 'policy'>
}
type Choice = Omit<ModelChoice, 'config'> & {
  config: { model: string }
  levels: AiReasoningSelection[]
}
interface ModelSettings {
  provider?: AiProviderId
  providers?: Partial<Record<AiProviderId, AiProviderConfig>>
  chatModels?: ModelChoice[] | undefined
  defaultChatModelId?: string | undefined
}
export interface ChatModelPickerProps {
  panel?: 'editor' | 'preview' | 'agent' | 'workspace'
  reasoning?: AiReasoningSelection
  loadSettings: () => Promise<ModelSettings>
  onChange: (id: string, reasoning?: AiReasoningSelection) => void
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
  placement?: 'above' | 'below'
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
  panel = 'editor',
  compact = false,
  placement = 'above',
  reasoning = 'default',
}: ChatModelPickerProps) {
  const tr = (text: string) => {
    const translated = translate(text)
    return translated === text ? (MODEL_LABELS[lang][text] ?? text) : translated
  }
  const [models, setModels] = useState<Choice[]>([])
  const [providerLevels, setProviderLevels] = useState<AiReasoningSelection[]>(['default'])
  const reasoningRef = useRef(reasoning)
  reasoningRef.current = reasoning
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
        const available = choices.map((m) => ({
          id: m.id,
          name: m.name,
          provider: m.provider,
          config: { model: m.config.model },
          levels: reasoningSelectionsFor(m.provider as AiProviderId, { apiKey: '', ...m.config }),
        }))
        const provider = settings.provider
        const config = provider && settings.providers?.[provider]
        const fallback: AiReasoningSelection[] =
          provider && config ? reasoningSelectionsFor(provider, config) : ['default']
        setProviderLevels(fallback)
        setModels(available)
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
        const supported =
          available.find((item) => item.id === (id || settings.defaultChatModelId))?.levels ??
          fallback
        if (!supported.includes(reasoningRef.current)) changeRef.current(id, 'default')
        else changeRef.current(id)
      } catch (cause) {
        if (alive && current === sequence) {
          logChatFailure(panel, cause)
          setError('loadFailed')
        }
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
  }, [storageKey, panel])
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
  const options = [
    {
      id: '',
      name: defaultLabel,
      levels: models.find((m) => m.id === defaultId)?.levels ?? providerLevels,
    },
    ...models,
  ]
  const labels = effortLabels[lang]
  const summary = current?.name ?? (selected ? selectedLabel : tr('Default'))
  const choose = (id: string, effort: AiReasoningSelection = 'default') => {
    selectedRef.current = id
    setSelected(id)
    setError(null)
    changeRef.current(id, effort)
    try {
      if (storageKey) localStorage.setItem(storageKey, id)
    } catch {
      /* Preference storage is optional. */
    }
  }
  return (
    <div className={`nawa-chat-model-control${compact ? ' is-compact' : ''}`}>
      {options.some((option) => option.levels.length > 1) ? (
        <ChatComposerMenu
          lang={lang}
          label={tr('Chat model')}
          role="menu"
          summary={reasoning === 'default' ? summary : summary + ' · ' + labels[reasoning]}
          description={selectedLabel + ' · ' + labels[reasoning]}
          icon={null}
          disabled={disabled}
          placement={placement}
          onOpen={() => refreshRef.current()}
          panelClassName="nawa-model-options"
        >
          {(close) => (
            <ModelOptions
              key={selected}
              lang={lang}
              models={options}
              selected={selected}
              reasoning={reasoning}
              onSelect={(id, level) => {
                choose(id, level)
                close()
              }}
            />
          )}
        </ChatComposerMenu>
      ) : (
        <label className="nawa-chat-model-label">
          <select
            aria-label={tr('Chat model')}
            title={selectedLabel}
            value={selected}
            disabled={disabled}
            onFocus={() => refreshRef.current()}
            onChange={(event) => {
              const id = event.target.value
              choose(id)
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
      )}
      {error && (
        <span role="alert" className="nawa-chat-model-error">
          {error === 'loadFailed' ? CHAT_LABELS[lang].failed : tr(error)}
          {onOpenSettings && (
            <button
              type="button"
              className="nawa-model-settings-link"
              onClick={async () => {
                try {
                  await onOpenSettings()
                } catch (cause) {
                  logChatFailure(panel, cause)
                  setError('loadFailed')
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

const effortLabels = {
  en: {
    title: 'Reasoning effort',
    back: 'Back to models',
    default: 'Model default',
    off: 'Off',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
  },
  ar: {
    title: 'مستوى الاستدلال',
    back: 'العودة إلى النماذج',
    default: 'إعداد النموذج الافتراضي',
    off: 'إيقاف',
    low: 'منخفض',
    medium: 'متوسط',
    high: 'مرتفع',
  },
  ja: {
    title: '推論の強度',
    back: 'モデルに戻る',
    default: 'モデルの既定値',
    off: 'オフ',
    low: '低',
    medium: '中',
    high: '高',
  },
}

function ModelOptions({
  lang,
  models,
  selected,
  reasoning,
  onSelect,
}: {
  lang: Lang
  models: Pick<Choice, 'id' | 'name' | 'levels'>[]
  selected: string
  reasoning: AiReasoningSelection
  onSelect: (id: string, level: AiReasoningSelection) => void
}) {
  const labels = effortLabels[lang]
  const [pending, setPending] = useState<string | null>(null)
  const model = models.find((item) => item.id === pending && item.levels.length > 1)
  const focusTarget = useRef<HTMLButtonElement>(null)
  const previous = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (previous.current !== pending) focusTarget.current?.focus()
    previous.current = pending
  }, [pending])
  if (!model)
    return (
      <>
        {models.map((item) => {
          const hasEffort = item.levels.length > 1
          return (
            <button
              type="button"
              role="menuitemradio"
              key={item.id}
              aria-label={item.name}
              ref={item.id === previous.current ? focusTarget : undefined}
              aria-checked={selected === item.id}
              onClick={() => (hasEffort ? setPending(item.id) : onSelect(item.id, 'default'))}
            >
              <bdi>{item.name}</bdi>
              {selected === item.id && <span aria-hidden="true">✓</span>}
              {hasEffort && (
                <span className="nawa-model-arrow" aria-hidden="true">
                  ›
                </span>
              )}
            </button>
          )
        })}
      </>
    )
  const active = selected === model.id && model.levels.includes(reasoning) ? reasoning : 'default'
  return (
    <>
      <button
        type="button"
        role="menuitem"
        aria-label={labels.back}
        onClick={() => setPending(null)}
      >
        <span className="nawa-model-arrow" aria-hidden="true">
          ‹
        </span>
        <bdi>{model.name}</bdi>
      </button>
      <div className="nawa-effort-title">{labels.title}</div>
      {model.levels.map((level) => (
        <button
          type="button"
          key={level}
          aria-label={labels[level]}
          role="menuitemradio"
          ref={active === level ? focusTarget : undefined}
          aria-checked={active === level}
          onClick={() => onSelect(model.id, level)}
        >
          <bdi>{labels[level]}</bdi>
          {active === level && <span aria-hidden="true">✓</span>}
        </button>
      ))}
    </>
  )
}
