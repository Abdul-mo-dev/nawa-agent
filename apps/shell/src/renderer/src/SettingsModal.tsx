// Modified for Nawa: product branding and upgrade compatibility.
import { ChatSkillsMenu, useChatSkills } from '@nawa/ui'
import { ChatModelsEditor } from './ChatModelsEditor'
import { ModelPolicyEditor } from './ModelPolicyEditor'
import {
  PanelActivityContext,
  PanelVisibility,
  usePanelActivity,
  type PanelActivity,
} from './explorer/panel-state'
import { useSidebarText } from './explorer/sidebar-i18n'
import {
  REDACTED_AI_KEY,
  validateChatModels,
  validateModelPolicy,
  modelCapabilityIdentity,
} from '@nawa/ai-provider/browser'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { ReactNode, Ref } from 'react'
import {
  FluentIcon,
  AI_CUSTOM_FONT_MAX_PX,
  AI_CUSTOM_FONT_MIN_PX,
  DEFAULT_AI_PANEL_PREFS,
  Dropdown,
  aiPanelFontPx,
  aiPanelPhysicalSide,
  clampAiCustomFontSize,
} from '@nawa/ui'
import type { AiFontSize, AiPanelPrefs, AiPanelSide } from '@nawa/ui'
import type { DecisionEndpoint, DefaultAppStatus, FileSearchSettings } from '../../shared/home-api'
import type { UpdateUiState } from '../../shared/update-api'
import type {
  SettingsSection,
  SettingsTarget,
  SettingsWindowState,
} from '../../shared/settings-window-api'
export type { SettingsSection, SettingsTarget } from '../../shared/settings-window-api'
import {
  maxOutputTokensOf,
  MAX_MAX_OUTPUT_TOKENS,
  MIN_MAX_OUTPUT_TOKENS,
  activeCustomEndpoint,
  clampMaxOutputTokens,
  customEndpointLabel,
  newCustomEndpointId,
  removeCustomEndpoint,
  selectCustomEndpoint,
  upsertCustomEndpoint,
} from '@nawa/ai-provider/browser'
import type {
  AiMediaProviderId,
  AiMediaProviderMeta,
  AiMediaSettings,
  AiSearchProviderMeta,
  AiSearchSettings,
  AiSettings,
} from '@nawa/ai-provider'
import { useI18n } from './locale'
import type { StringKey, TFunc } from './locale'
import type { AiCatalogEntry, DocTheme, UiTheme } from '../../shared/home-api'
import { ProviderLogo } from './provider-logos'
import { IntegrationsPane, skillUpdateDue } from './IntegrationsPane'
import { LocalModelsSettings } from './local-models/LocalModelsSettings'
import { KnowledgeSettings } from './KnowledgeSettings'
import { appearanceStrings } from './i18n/strings-appearance'
import { localModelStrings } from './i18n/strings-local-models'
import { explorerText } from './explorer/strings'
import { computerLabels } from './general-agent/computer-labels'
import { AppearanceSettings } from './appearance/AppearanceSettings'
import { settingsCopy } from './settings-copy'
import { connectionsNavigationCopy } from './connections/connections-navigation-copy'
import { WindowControls } from './WindowControls'
import './settings.css'

const ConnectionsSettings = lazy(() =>
  import('./connections/ConnectionsSettings').then((module) => ({
    default: module.ConnectionsSettings,
  })),
)

// One settings surface, embedded in the shell or opened as a modal.

// All values go through the existing home IPC; nothing is stored locally.

// sorted by ISO 639 language code — native-script labels have no natural
// shared alphabet, so the code is the ordering key
const LANG_OPTIONS = [
  { value: 'ar', label: 'العربية' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' },
] as const

// GenMail's option order: follow-system first, then the manual picks
const THEME_OPTIONS = [
  { value: 'system', labelKey: 'themeSystem' },
  { value: 'light', labelKey: 'themeLight' },
  { value: 'dark', labelKey: 'themeDark' },
] as const satisfies readonly { value: UiTheme; labelKey: StringKey }[]

// Document page theme (upstream issue #1811): the canvas/paper preference the editors follow;
// 'follow' keeps the pre-existing behavior of riding the UI theme
const DOC_THEME_OPTIONS = [
  { value: 'follow', labelKey: 'docThemeFollowApp' },
  { value: 'light', labelKey: 'themeLight' },
  { value: 'dark', labelKey: 'themeDark' },
] as const satisfies readonly { value: DocTheme; labelKey: StringKey }[]

const AI_FONT_SIZE_OPTIONS = [
  { value: 'default', labelKey: 'aiFontSizeDefault' },
  { value: 'large', labelKey: 'aiFontSizeLarge' },
  { value: 'xlarge', labelKey: 'aiFontSizeXLarge' },
  { value: 'custom', labelKey: 'aiFontSizeCustom' },
] as const satisfies readonly { value: AiFontSize; labelKey: StringKey }[]

const CHANNEL_OPTIONS = [
  { value: 'stable', labelKey: 'channelStable' },
  { value: 'beta', labelKey: 'channelBeta' },
] as const satisfies readonly { value: 'stable' | 'beta'; labelKey: StringKey }[]

/** px stepper for the custom AI panel text size; in-range values apply live,
 * out-of-range or partial input is clamped on blur */
function CustomFontSizeInput({
  value,
  label,
  onCommit,
}: {
  value: number
  label: string
  onCommit: (px: number) => void
}) {
  const [draft, setDraft] = useState(String(value))
  const [editing, setEditing] = useState(false)
  const shown = editing ? draft : String(value)
  const commit = (raw: string) => {
    const px = clampAiCustomFontSize(raw)
    if (px !== null && px !== value) onCommit(px)
  }
  return (
    <label className="set-num">
      <input
        type="number"
        className="set-input set-num-input"
        aria-label={label}
        min={AI_CUSTOM_FONT_MIN_PX}
        max={AI_CUSTOM_FONT_MAX_PX}
        step={1}
        value={shown}
        onFocus={() => {
          setDraft(String(value))
          setEditing(true)
        }}
        onChange={(e) => {
          setDraft(e.target.value)
          const n = Number(e.target.value)
          if (Number.isInteger(n) && n >= AI_CUSTOM_FONT_MIN_PX && n <= AI_CUSTOM_FONT_MAX_PX) {
            onCommit(n)
          }
        }}
        onBlur={() => {
          commit(draft)
          setEditing(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
      <span className="set-num-unit">px</span>
    </label>
  )
}

export type SectionId = SettingsSection

const SECTIONS: readonly { id: SettingsSection; labelKey?: StringKey }[] = [
  { id: 'general', labelKey: 'setSecGeneral' },
  { id: 'appearance' },
  { id: 'aiModel', labelKey: 'setSecAiModel' },
  { id: 'aiMedia', labelKey: 'setSecAiMedia' },
  { id: 'chat' },
  { id: 'knowledge' },
  { id: 'connections' },
  { id: 'integrations', labelKey: 'setSecIntegrations' },
  { id: 'privacy' },
  { id: 'about', labelKey: 'setSecAbout' },
]

function SectionIcon({ id }: { id: SettingsSection }) {
  if (id === 'appearance') return <FluentIcon name="Desktop" size={16} />
  if (id === 'chat') return <FluentIcon name="Chat" size={16} />
  if (id === 'privacy') return <FluentIcon name="PersonLink" size={16} />
  if (id === 'connections') return <FluentIcon name="PersonLink" size={16} />
  if (id === 'knowledge') return <FluentIcon name="BookOpen" size={16} />
  if (id === 'aiModel') {
    return <FluentIcon name="Sparkle" size={16} />
  }
  if (id === 'aiMedia') {
    return <FluentIcon name="Image" size={16} />
  }
  if (id === 'integrations') {
    return <FluentIcon name="PlugConnected" size={16} />
  }
  if (id === 'general') {
    return <FluentIcon name="Options" size={16} />
  }
  return <FluentIcon name="Info" size={16} />
}

/** label-over-value field row with an optional right-aligned action */
function Field({
  label,
  value,
  valueTitle,
  action,
}: {
  label: string
  value: string
  valueTitle?: string
  action?: ReactNode
}) {
  return (
    <div className="set-field">
      <div className="set-field-text">
        <div className="set-field-label">{label}</div>
        <div className="set-field-value" data-tip={valueTitle}>
          {value}
        </div>
      </div>
      {action}
    </div>
  )
}

/**
 * Long enough that typing an address does not fire a request per keystroke,
 * short enough that the picker is populated by the time the eye reaches it.
 */
const CUSTOM_MODELS_DEBOUNCE_MS = 400

/** replace one catalog entry's model list, leaving every other entry untouched */
function foldModels(providerId: string, models: string[]) {
  return (current: AiCatalogEntry[]): AiCatalogEntry[] =>
    current.map((entry) =>
      entry.id === providerId ? { ...entry, models, defaultModel: '' } : entry,
    )
}

/** AI model pane: provider / model / key / base URL, saved to userData/ai-settings.json */
export function AiModelPane({ t, embedded = false }: { t: TFunc; embedded?: boolean }) {
  const id = useId()
  const fieldId = (name: string) => `${id}-${name}`
  const { s } = useSidebarText()
  const [baseline, setBaseline] = useState<AiSettings | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [saving, setSaving] = useState(false)
  const [catalog, setCatalog] = useState<AiCatalogEntry[]>(
    () => window.aiOffice.getAiProviders?.() ?? [],
  )
  const [settings, setSettings] = useState<AiSettings | null>(null)
  const [dirty, setDirty] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [saved, setSaved] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; error?: string } | null>(null)
  /** free-typed value of the output-cap field; committed (and clamped) on blur */
  const [maxTokensDraft, setMaxTokensDraft] = useState<string | null>(null)
  usePanelActivity(
    'provider',
    'settings',
    testing || saving
      ? { kind: 'busy', text: s('Working…'), dirty: dirty || maxTokensDraft !== null }
      : error
        ? { kind: 'error', text: error, dirty: dirty || maxTokensDraft !== null }
        : dirty || maxTokensDraft !== null
          ? { kind: 'unsaved', text: s('Unsaved model settings') }
          : null,
  )

  const refreshCodexModels = useCallback(async (cliPath = '', selectedModel = '') => {
    if (!window.aiOffice.getCodexModels) return
    const live = await window.aiOffice.getCodexModels(cliPath)
    setCatalog((current) =>
      current.map((entry) => {
        if (entry.id !== 'codex') return entry
        const models =
          selectedModel && !live.models.includes(selectedModel)
            ? [selectedModel, ...live.models]
            : live.models
        return { ...entry, models, defaultModel: live.defaultModel }
      }),
    )
  }, [])

  // Re-read on every outside write (composer model chip) while the form has no
  // unsaved edits; a dirty form keeps the user's draft and saves it as is.
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty || maxTokensDraft !== null
  /** bumped on every outside reload so a connection test that was still running reports nothing */
  const testSeqRef = useRef(0)
  useEffect(() => {
    let alive = true
    const load = () => {
      setError('')
      void window.aiOffice
        .getAiSettings?.()
        .then((s) => {
          if (!alive || !s) return
          testSeqRef.current += 1
          setTesting(false)
          setTestResult(null)
          setSaved(false)
          setSettings(s)
          setBaseline(s)
          setDirty(false)
          setConflict(false)
          setMaxTokensDraft(null)
          const codex = s.providers.codex
          if (codex) {
            void refreshCodexModels(codex.cliPath ?? '', codex.model).catch(() => undefined)
          }
        })
        .catch((cause) => {
          if (alive) setError(cause instanceof Error ? cause.message : String(cause))
        })
    }
    load()
    const off = window.aiOffice.onAiSettingsChanged?.(() => {
      if (!dirtyRef.current) load()
    })
    return () => {
      alive = false
      off?.()
    }
  }, [refreshCodexModels, retry])

  // A user-hosted endpoint gets the same live model list as Codex, asked of the
  // endpoint itself. Keyed on the catalog's `needsBaseUrl` flag rather than on
  // the literal 'custom' id, so it follows the slot rather than the name, and
  // stays a no-op while any other provider is selected — a local server saved

  const endpointProvider = catalog.find(
    (entry) => entry.id === settings?.provider && entry.needsBaseUrl,
  )?.id
  const endpointConfig = settings ? settings.providers[settings.provider] : undefined
  const endpointBaseUrl = (endpointConfig?.baseUrl ?? '').trim()
  const endpointApiKey = endpointConfig?.apiKey ?? ''
  // The stored model decides where the pin goes below, but changing it must not
  // send another request, so it is read when the reply lands rather than keyed on.
  const selectedModelRef = useRef('')
  useEffect(() => {
    selectedModelRef.current = endpointConfig?.model ?? ''
  })
  /** the address that produced the list currently folded in; '' when none is */
  const listedForRef = useRef('')

  useEffect(() => {
    if (!endpointProvider) return
    // A list belonging to a different server — or to no server, once the address
    // is cleared — is misinformation, so it goes the moment the address changes:
    // the free-text box is the honest thing to show while the answer is unknown.
    if (listedForRef.current && listedForRef.current !== endpointBaseUrl) {
      listedForRef.current = ''
      setCatalog(foldModels(endpointProvider, []))
    }
    if (!endpointBaseUrl || !window.aiOffice.getCustomModels) return
    let cancelled = false
    const timer = setTimeout(() => {
      void window.aiOffice
        .getCustomModels(endpointBaseUrl, endpointApiKey)
        .then((live) => {
          // A server that will not answer leaves the current list alone: a blip
          // must not wipe a picker mid-use.
          if (cancelled || !live || live.models.length === 0) return
          // A hand-typed id is pinned to the top so it never vanishes from the
          // picker. The catalog is the only thing written — writing settings
          // here would revert whatever the user typed while the probe was in
          // flight, since `updateConfig` rebuilds them from its own render.
          const selected = selectedModelRef.current.trim()
          const models =
            selected && !live.models.includes(selected) ? [selected, ...live.models] : live.models
          listedForRef.current = endpointBaseUrl
          setCatalog(foldModels(endpointProvider, models))
        })
        .catch(() => undefined)
    }, CUSTOM_MODELS_DEBOUNCE_MS)
    // React's own cleanup drops a superseded reply, so a slow answer from the
    // previous address can never overwrite a fast one from the current address.
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [endpointProvider, endpointBaseUrl, endpointApiKey])

  if (!settings)
    return (
      <div className="nawa-model-scroll">
        <p role={error ? 'alert' : 'status'}>{error || s('Loading model settings…')}</p>
        {error && (
          <button className="set-btn" onClick={() => setRetry((value) => value + 1)}>
            {s('Retry')}
          </button>
        )}
      </div>
    )
  const provider = settings.provider
  const meta = catalog.find((c) => c.id === provider)
  const config = settings.providers[provider] ?? {
    apiKey: '',
    model: meta?.defaultModel ?? '',
    baseUrl: undefined,
    cliPath: undefined,
  }
  const isCodex = provider === 'codex'

  const touch = () => {
    setDirty(true)
    setConflict(false)
    setSaved(false)
    setTestResult(null)
    setError('')
  }
  const endpoint = meta?.needsBaseUrl ? activeCustomEndpoint(settings) : undefined
  const updateConfig = (patch: Partial<typeof config>) => {
    if (meta?.needsBaseUrl) {
      // the slot mirrors the active endpoint, so the edit lands on the endpoint
      const base = endpoint ?? {
        id: newCustomEndpointId(),
        name: '',
        baseUrl: config.baseUrl ?? '',
        apiKey: config.apiKey,
        model: config.model,
        ...(config.policy ? { policy: config.policy } : {}),
      }
      const { cliPath: _cli, ...fields } = patch
      setSettings(upsertCustomEndpoint(settings, { ...base, ...fields }, true))
    } else {
      setSettings({
        ...settings,
        providers: { ...settings.providers, [provider]: { ...config, ...patch } },
      })
    }
    touch()
  }
  const addEndpoint = () => {
    setSettings(
      upsertCustomEndpoint(
        settings,
        { id: newCustomEndpointId(), name: '', baseUrl: '', apiKey: '', model: '' },
        true,
      ),
    )
    touch()
  }
  const renameEndpoint = (name: string) => {
    if (!endpoint) return
    setSettings(upsertCustomEndpoint(settings, { ...endpoint, name }))
    touch()
  }
  const pickEndpoint = (id: string) => {
    setSettings(selectCustomEndpoint(settings, id))
    touch()
  }
  const deleteEndpoint = () => {
    if (!endpoint) return
    setSettings(removeCustomEndpoint(settings, endpoint.id))
    touch()
  }
  const parseOutputLimit = (draft: string) => {
    const parsed = Number.parseInt(draft, 10)
    return Number.isFinite(parsed)
      ? clampMaxOutputTokens(parsed)
      : maxOutputTokensOf({ ...settings, maxOutputTokens: undefined })
  }
  const withOutputLimit = (value: number) => {
    const policy = { ...config.policy, outputTokens: value }
    const next = {
      ...settings,
      maxOutputTokens: value,
      providers: {
        ...settings.providers,
        [settings.provider]: { ...config, policy },
      },
    }
    // The active endpoint owns the custom slot; saving only the mirror would
    // lose this edit when the settings normalizer resolves the endpoint list.
    return endpoint ? upsertCustomEndpoint(next, { ...endpoint, policy }) : next
  }
  /** Commit the output-cap input: clamp what was typed and drop a no-op edit */
  const commitMaxTokens = () => {
    if (maxTokensDraft === null) return
    setMaxTokensDraft(null)
    const next = parseOutputLimit(maxTokensDraft)
    if (next === maxOutputTokensOf(settings)) return
    setSettings(withOutputLimit(next))
    touch()
  }
  const selectProvider = (id: AiSettings['provider']) => {
    setSettings({
      ...settings,
      provider: id,
    })
    touch()
  }
  const save = async () => {
    let next =
      maxTokensDraft === null ? settings : withOutputLimit(parseOutputLimit(maxTokensDraft))
    const savedEndpoint = meta?.needsBaseUrl ? activeCustomEndpoint(next) : undefined
    if (savedEndpoint && listedForRef.current === savedEndpoint.baseUrl) {
      const live = (meta?.models ?? []).filter((m) => m !== savedEndpoint.model)
      if (live.length) next = upsertCustomEndpoint(next, { ...savedEndpoint, models: live })
    }
    const profileError =
      validateChatModels(next) ?? validateModelPolicy(next.provider, next.providers[next.provider])
    if (profileError) {
      setError(profileError)
      return
    }
    setSaving(true)
    setError('')
    try {
      const current = await window.aiOffice.getAiSettings()
      if (JSON.stringify(current) !== JSON.stringify(baseline)) {
        setConflict(true)
        setError(
          s('Model settings changed in another editor. Reload the current settings before saving.'),
        )
        return
      }
      await window.aiOffice.setAiSettings(next)
      const savedSettings = await window.aiOffice.getAiSettings()
      setSettings(savedSettings)
      setBaseline(savedSettings)
      setMaxTokensDraft(null)
      setDirty(false)
      setConflict(false)
      setSaved(true)
      window.dispatchEvent(new Event('nawa:models-changed'))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setConflict(message.includes('AI settings changed'))
      setError(message)
    } finally {
      setSaving(false)
    }
  }
  const test = () => {
    const seq = ++testSeqRef.current
    setTesting(true)
    setTestResult(null)
    window.aiOffice
      .testAiSettings?.({
        ...settings,
        selectedChatModelId: undefined,
        defaultChatModelId: undefined,
      })
      .then((r) => {
        if (seq !== testSeqRef.current) return
        setTestResult(r ?? { ok: false })
        if (r?.capabilities) {
          const tested = r.capabilities
          setSettings((current) => {
            if (!current) return current
            const connection = current.providers[provider]
            if (modelCapabilityIdentity(provider, connection) !== tested.identity) return current
            const policy = { ...connection.policy, tested }
            const next = {
              ...current,
              providers: {
                ...current.providers,
                [provider]: { ...connection, policy },
              },
            }
            const testedEndpoint = provider === 'custom' ? activeCustomEndpoint(current) : undefined
            return testedEndpoint ? upsertCustomEndpoint(next, { ...testedEndpoint, policy }) : next
          })
          setDirty(true)
          setSaved(false)
        }
        if (r?.ok && isCodex) {
          void refreshCodexModels(config.cliPath ?? '', config.model).catch(() => undefined)
        }
      })
      .catch((error) => {
        if (seq !== testSeqRef.current) return
        setTestResult({ ok: false, error: error instanceof Error ? error.message : String(error) })
      })
      .finally(() => {
        if (seq === testSeqRef.current) setTesting(false)
      })
  }

  return (
    <div className="nawa-model-pane">
      <fieldset className="nawa-model-scroll" disabled={saving || testing}>
        {!embedded && <h3 className="set-pane-title">{s('Nawa chat model')}</h3>}
        <div className="set-field">
          <div className="set-field-text">
            <label className="set-field-label">{t('setAiProvider')}</label>
          </div>
          <Dropdown
            className="set-dd"
            value={provider}
            ariaLabel={t('setAiProvider')}
            options={catalog.map((c) => ({
              value: c.id,
              label: c.label,
              render: (
                <>
                  <ProviderLogo id={c.id} />
                  {c.label}
                </>
              ),
            }))}
            onPick={(v) => selectProvider(v as AiSettings['provider'])}
          />
        </div>
        <div className="set-field-desc set-ai-note">
          {isCodex ? t('setAiCodexHint') : t('setAiByokNote')}
        </div>
        {meta?.needsBaseUrl && (
          <>
            <div className="set-field">
              <div className="set-field-text">
                <div className="set-field-stack">
                  <label className="set-field-label">{t('setAiEndpoint')}</label>
                  <div className="set-field-desc">{t('setAiEndpointHint')}</div>
                </div>
              </div>
              <div className="set-ai-endpoint-row">
                {endpoint && (
                  <Dropdown
                    className="set-dd"
                    value={endpoint.id}
                    ariaLabel={t('setAiEndpoint')}
                    options={(settings.customEndpoints ?? []).map((e) => ({
                      value: e.id,
                      label: customEndpointLabel(e, meta.label),
                    }))}
                    onPick={pickEndpoint}
                  />
                )}
                <button className="set-btn" type="button" onClick={addEndpoint}>
                  {t('setAiEndpointAdd')}
                </button>
                {endpoint && (
                  <button className="set-btn" type="button" onClick={deleteEndpoint}>
                    {t('setAiEndpointRemove')}
                  </button>
                )}
              </div>
            </div>
            {endpoint && (
              <div className="set-field">
                <div className="set-field-text">
                  <label className="set-field-label" htmlFor={fieldId('set-ai-endpoint-name')}>
                    {t('setAiEndpointName')}
                  </label>
                </div>
                <input
                  id={fieldId('set-ai-endpoint-name')}
                  className="set-input"
                  type="text"
                  value={endpoint.name}
                  placeholder={customEndpointLabel(endpoint, meta.label)}
                  spellCheck={false}
                  onChange={(e) => renameEndpoint(e.target.value)}
                />
              </div>
            )}
          </>
        )}
        <div className="set-field">
          <div className="set-field-text">
            <label className="set-field-label" htmlFor={fieldId('set-ai-model')}>
              {t('setAiModelId')}
            </label>
          </div>
          {meta && meta.models.length > 0 ? (
            <Dropdown
              className="set-dd"
              value={config.model || meta.defaultModel}
              ariaLabel={t('setAiModelId')}
              options={meta.models.map((m) => ({ value: m, label: m }))}
              onPick={(m) => updateConfig({ model: m })}
            />
          ) : (
            <input
              id={fieldId('set-ai-model')}
              className="set-input"
              type="text"
              value={config.model}
              placeholder="model-id"
              spellCheck={false}
              onChange={(e) => updateConfig({ model: e.target.value })}
            />
          )}
        </div>
        {isCodex ? (
          <div className="set-field">
            <div className="set-field-text">
              <div className="set-field-stack">
                <label className="set-field-label" htmlFor={fieldId('set-ai-cli-path')}>
                  {t('setAiCodexPath')}
                </label>
                <div className="set-field-desc">{t('setAiCodexPathHint')}</div>
              </div>
            </div>
            <input
              id={fieldId('set-ai-cli-path')}
              className="set-input"
              type="text"
              value={config.cliPath ?? ''}
              placeholder={t('setAiCodexAutoPlaceholder')}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => updateConfig({ cliPath: e.target.value.trim() })}
              onBlur={(e) => {
                const cliPath = e.target.value.trim()
                void refreshCodexModels(cliPath, config.model).catch(() => undefined)
              }}
            />
          </div>
        ) : (
          <>
            <div className="set-field">
              <div className="set-field-text">
                <div className="set-field-stack">
                  <label className="set-field-label" htmlFor={fieldId('set-ai-key')}>
                    {provider === 'custom' ? s('API key (optional)') : t('setAiApiKey')}
                  </label>
                  <div className="set-field-desc">{t('setAiKeyHint')}</div>
                </div>
              </div>
              <input
                id={fieldId('set-ai-key')}
                className="set-input"
                type="password"
                value={config.apiKey === REDACTED_AI_KEY ? '' : config.apiKey}
                placeholder={
                  config.apiKey === REDACTED_AI_KEY
                    ? s('Saved key · enter a replacement')
                    : (meta?.keyPlaceholder ?? 'API Key')
                }
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => updateConfig({ apiKey: e.target.value.trim() })}
              />
              {config.apiKey === REDACTED_AI_KEY && (
                <button
                  type="button"
                  className="set-btn"
                  onClick={() => updateConfig({ apiKey: '' })}
                >
                  {s('Remove saved key')}
                </button>
              )}
            </div>
            <div className="set-field">
              <div className="set-field-text">
                <div className="set-field-stack">
                  <label className="set-field-label" htmlFor={fieldId('set-ai-base-url')}>
                    {t('setAiBaseUrl')}
                  </label>
                  {!meta?.needsBaseUrl && (
                    <div className="set-field-desc">{t('setAiBaseUrlHint')}</div>
                  )}
                </div>
              </div>
              <input
                id={fieldId('set-ai-base-url')}
                className="set-input"
                type="text"
                value={config.baseUrl ?? ''}
                placeholder={
                  provider === 'custom' ? 'http://127.0.0.1:8082/v1' : meta?.defaultBaseUrl
                }
                spellCheck={false}
                onChange={(e) => updateConfig({ baseUrl: e.target.value.trim() })}
              />
            </div>
          </>
        )}
        <details className="nawa-model-advanced">
          <summary>{s('Advanced model settings')}</summary>
          <div className="set-field">
            <div className="set-field-text">
              <div className="set-field-stack">
                <label className="set-field-label" htmlFor={fieldId('set-ai-max-tokens')}>
                  {t('setAiMaxTokens')}
                </label>
                <div className="set-field-desc">{t('setAiMaxTokensDesc')}</div>
              </div>
            </div>
            <input
              id={fieldId('set-ai-max-tokens')}
              className="set-input"
              type="number"
              min={MIN_MAX_OUTPUT_TOKENS}
              max={MAX_MAX_OUTPUT_TOKENS}
              step={1024}
              value={maxTokensDraft ?? String(maxOutputTokensOf(settings))}
              onChange={(e) => setMaxTokensDraft(e.target.value)}
              onBlur={commitMaxTokens}
            />
          </div>

          <ModelPolicyEditor
            provider={provider}
            config={config}
            embedded
            hideOutput
            onChange={(value) => updateConfig(value)}
          />
        </details>
        <ChatModelsEditor
          settings={settings}
          savedSettings={baseline ?? undefined}
          catalog={catalog}
          onChange={(next) => {
            setSettings(next)
            touch()
          }}
          onTested={(id, tested) => {
            setSettings((current) =>
              current
                ? {
                    ...current,
                    chatModels: current.chatModels?.map((model) =>
                      model.id === id &&
                      modelCapabilityIdentity(model.provider, model.config) === tested.identity
                        ? {
                            ...model,
                            config: { ...model.config, policy: { ...model.config.policy, tested } },
                          }
                        : model,
                    ),
                  }
                : current,
            )
            touch()
          }}
          onGeneralAgentTested={(id, generalAgentTest) => {
            setSettings((current) =>
              current
                ? {
                    ...current,
                    chatModels: current.chatModels?.map((model) =>
                      model.id === id &&
                      modelCapabilityIdentity(model.provider, model.config) ===
                        generalAgentTest.identity
                        ? {
                            ...model,
                            config: {
                              ...model.config,
                              policy: { ...model.config.policy, generalAgentTest },
                            },
                          }
                        : model,
                    ),
                  }
                : current,
            )
            touch()
          }}
        />
      </fieldset>
      <div className="set-pane-footer">
        {error && (
          <p className="nawa-form-error" role="alert">
            {error}
          </p>
        )}
        {conflict && (
          <button
            className="set-btn"
            disabled={saving || testing}
            onClick={() => setRetry((value) => value + 1)}
          >
            {s('Reload current settings')}
          </button>
        )}
        {(dirty || maxTokensDraft !== null) && <span role="status">{s('Unsaved changes')}</span>}
        <AiStatusPill
          status={
            testing
              ? { kind: 'testing', text: t('setAiTesting') }
              : testResult
                ? testResult.ok
                  ? { kind: 'ok', text: t('setAiTestOk') }
                  : { kind: 'err', text: testResult.error || t('setAiTestFail') }
                : saved
                  ? { kind: 'ok', text: t('setAiSaved') }
                  : null
          }
        />
        <button className="set-btn" disabled={testing || saving} onClick={test}>
          {t('setAiTest')}
        </button>
        <button
          className="set-btn"
          disabled={saving || testing || (!dirty && maxTokensDraft === null)}
          onClick={() => {
            setSettings(baseline)
            setDirty(false)
            setMaxTokensDraft(null)
            setError('')
            setSaved(false)
            setTestResult(null)
          }}
        >
          {s('Discard changes')}
        </button>
        <button
          className="set-btn primary"
          disabled={saving || testing || (!dirty && maxTokensDraft === null)}
          onClick={save}
        >
          {saving ? s('Saving…') : t('setAiSave')}
        </button>
      </div>
    </div>
  )
}

type Capability = 'image' | 'analysis' | 'video' | 'search'
/** a tested block: the four capabilities plus the decision-model reranker of the local file search */
type TestedBlock = Capability | 'rerank'
type TestResult = { ok: boolean; error?: string }

/** Jev routes first (OpenRouter is the default), then the other decision-model servers */
const DECISION_ENDPOINTS: { value: DecisionEndpoint; label: string }[] = [
  { value: 'openrouter', label: 'Jev (OpenRouter)' },
  { value: 'direct', label: 'Jev (TypeSafe API)' },
  { value: 'perplexity', label: 'Perplexity' },
  { value: 'liquid', label: 'Liquid AI (d1)' },
  { value: 'cloudflare', label: 'Cloudflare' },
  { value: 'kev', label: 'Kev (local)' },
  { value: 'rizzo', label: 'Rizzo Flow (local)' },
  { value: 'custom', label: 'Custom (/v1/systemone)' },
]

/**
 * AI media & search pane, one block per capability — web search, image
 * generation, image analysis, video analysis — each with the same
 * provider / model / key / base URL rows as the AI Model pane. A vendor's key
 * and base URL are stored once and shared by every block that picks it.
 * Saved into the same ai-settings.json as the chat provider.
 */
function AiMediaPane({
  t,
  onFileSearchChange,
  focusBlock,
  focusRequest,
}: {
  t: TFunc
  onFileSearchChange?: () => void
  focusBlock?: TestedBlock
  /** Each incoming target is a new request, even when its section and block match. */
  focusRequest?: SettingsTarget | null
}) {
  const { s } = useSidebarText()
  const [mediaCatalog] = useState<AiMediaProviderMeta[]>(
    () => window.aiOffice.getAiMediaProviders?.() ?? [],
  )
  const [searchCatalog] = useState<AiSearchProviderMeta[]>(
    () => window.aiOffice.getAiSearchProviders?.() ?? [],
  )
  const [settings, setSettings] = useState<AiSettings | null>(null)
  const [loadRetry, setLoadRetry] = useState(0)
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const [fileSearch, setFileSearchState] = useState<FileSearchSettings | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saved, setSaved] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResults, setTestResults] = useState<Partial<Record<TestedBlock, TestResult>> | null>(
    null,
  )
  usePanelActivity(
    'provider',
    'media-settings',
    saving || testing
      ? { kind: 'busy', text: s('Working…'), dirty }
      : dirty
        ? { kind: 'unsaved', text: s('Unsaved changes') }
        : saveError
          ? { kind: 'error', text: saveError }
          : null,
  )
  const blockNodes = useRef(new Map<TestedBlock, HTMLDivElement>())
  const handledFocusRequest = useRef<SettingsTarget | null>(null)
  const ready = settings !== null && (focusBlock !== 'rerank' || fileSearch !== null)
  useEffect(() => {
    if (!focusBlock || !focusRequest || !ready || handledFocusRequest.current === focusRequest)
      return
    const element = blockNodes.current.get(focusBlock)
    if (!element) return
    element.scrollIntoView?.({ block: 'start' })
    element.focus({ preventScroll: true })
    handledFocusRequest.current = focusRequest
  }, [focusBlock, focusRequest, ready])

  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  const testSeqRef = useRef(0)
  useEffect(() => {
    let alive = true
    const load = () => {
      void window.aiOffice
        .getAiSettings?.()
        .then((s) => {
          if (!alive || !s) return
          testSeqRef.current += 1
          setTesting(false)
          setTestResults(null)
          setSaved(false)
          setSettings(s)
          setDirty(false)
          setSaveError('')
        })
        .catch((error) => {
          if (alive) setSaveError(error instanceof Error ? error.message : String(error))
        })
    }
    load()
    void window.aiOffice
      .getFileSearchSettings?.()
      .then((v) => {
        if (alive && v) setFileSearchState(v)
      })
      .catch((error) => {
        if (alive) setSaveError(error instanceof Error ? error.message : String(error))
      })
    // this pane saves the whole file too: follow chip switches while clean
    const off = window.aiOffice.onAiSettingsChanged?.(() => {
      if (!dirtyRef.current) load()
    })
    return () => {
      alive = false
      off?.()
    }
  }, [loadRetry])

  if (!settings)
    return (
      <div className="nawa-model-scroll">
        <p role={saveError ? 'alert' : 'status'}>{saveError || s('Loading model settings…')}</p>
        {saveError && (
          <button className="set-btn" onClick={() => setLoadRetry((value) => value + 1)}>
            {s('Retry')}
          </button>
        )}
      </div>
    )
  if (!settings.media || !settings.search)
    return <p role="alert">{s('Media settings are unavailable. Reload the current settings.')}</p>
  const media: AiMediaSettings = settings.media
  const search: AiSearchSettings = settings.search

  const touch = () => {
    setDirty(true)
    setSaveError('')
    setSaved(false)
    setTestResults(null)
  }
  const setMedia = (next: AiMediaSettings) => {
    setSettings({ ...settings, media: next })
    touch()
  }
  const setSearch = (next: AiSearchSettings) => {
    setSettings({ ...settings, search: next })
    touch()
  }
  const setFileSearch = (next: FileSearchSettings) => {
    setFileSearchState(next)
    touch()
  }
  const mediaConfigOf = (id: AiMediaProviderId) => {
    const meta = mediaCatalog.find((m) => m.id === id)
    return (
      media.providers[id] ?? {
        apiKey: '',
        imageModel: meta?.defaultImageModel ?? '',
        analysisModel: meta?.defaultAnalysisModel ?? '',
      }
    )
  }
  const updateMediaConfig = (
    id: AiMediaProviderId,
    patch: Partial<AiMediaSettings['providers'][AiMediaProviderId]>,
  ) =>
    setMedia({
      ...media,
      providers: { ...media.providers, [id]: { ...mediaConfigOf(id), ...patch } },
    })

  const save = async () => {
    const profileError = validateChatModels(settings)
    if (profileError) {
      setSaveError(profileError)
      return
    }
    setSaving(true)
    setSaveError('')
    try {
      await window.aiOffice.setAiSettings(settings)
      setSettings(await window.aiOffice.getAiSettings())
      if (fileSearch) await window.aiOffice.setFileSearchSettings?.(fileSearch)
      onFileSearchChange?.()
      setDirty(false)
      setSaved(true)
      window.dispatchEvent(new Event('nawa:models-changed'))
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }
  // every block reports its own verdict; blocks sharing a vendor share that vendor's one check
  const test = async () => {
    const seq = ++testSeqRef.current
    setTesting(true)
    setTestResults(null)
    const results: Partial<Record<TestedBlock, TestResult>> = {}
    const fallback: TestResult = { ok: true }
    const vendorChecks = new Map<AiMediaProviderId, Promise<TestResult>>()
    const vendorCheck = (id: AiMediaProviderId) => {
      let pending = vendorChecks.get(id)
      if (!pending) {
        pending =
          window.aiOffice.testAiMediaSettings?.({ provider: id, config: mediaConfigOf(id) }) ??
          Promise.resolve(fallback)
        vendorChecks.set(id, pending)
      }
      return pending
    }
    const blocks: [TestedBlock, () => Promise<TestResult>][] = [
      [
        'search',
        () =>
          window.aiOffice.testAiSearchSettings?.({
            provider: search.provider,
            apiKey:
              search.provider === 'auto' ? '' : (search.providers[search.provider]?.apiKey ?? ''),
          }) ?? Promise.resolve(fallback),
      ],
      ['image', () => vendorCheck(media.imageProvider)],
      ['analysis', () => vendorCheck(media.analysisProvider)],
      ['video', () => vendorCheck(media.videoAnalysisProvider)],
    ]
    if (fileSearch?.rerank) {
      blocks.push([
        'rerank',
        () => window.aiOffice.testFileSearchRerank?.(fileSearch) ?? Promise.resolve(fallback),
      ])
    }
    await Promise.all(
      blocks.map(async ([block, run]) => {
        try {
          results[block] = await run()
        } catch (error) {
          results[block] = {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }
        }
      }),
    )
    if (seq !== testSeqRef.current) return
    setTestResults(results)
    setTesting(false)
  }

  const blockLabel = (block: TestedBlock) =>
    block === 'search'
      ? t('setAiCapSearch')
      : block === 'image'
        ? t('setAiCapImage')
        : block === 'analysis'
          ? t('setAiCapAnalysis')
          : block === 'video'
            ? t('setAiCapVideo')
            : t('setAiCapFileSearch')
  const blockProvider = (block: TestedBlock) => {
    if (block === 'rerank')
      return DECISION_ENDPOINTS.find((e) => e.value === fileSearch?.endpoint)?.label ?? ''
    if (block === 'search')
      return searchCatalog.find((m) => m.id === search.provider)?.label ?? search.provider
    const id =
      block === 'image'
        ? media.imageProvider
        : block === 'video'
          ? media.videoAnalysisProvider
          : media.analysisProvider
    return mediaCatalog.find((m) => m.id === id)?.label ?? id
  }
  const blockStatus = (block: TestedBlock): AiStatus | null => {
    if (testing) return { kind: 'testing', text: t('setAiTesting') }
    const r = testResults?.[block]
    if (!r) return null
    return r.ok
      ? { kind: 'ok', text: t('setAiTestOk') }
      : { kind: 'err', text: r.error || t('setAiTestFail') }
  }
  const subhead = (block: TestedBlock, title: string) => (
    <div
      className="set-pane-subhead"
      tabIndex={-1}
      ref={(element) => {
        if (element) blockNodes.current.set(block, element)
        else blockNodes.current.delete(block)
      }}
    >
      <h4 className="set-pane-subtitle">{title}</h4>
      <AiStatusPill status={blockStatus(block)} />
    </div>
  )
  const failed = testResults
    ? (Object.keys(testResults) as TestedBlock[]).filter((b) => !testResults[b]?.ok)
    : []
  const headStatus: AiStatus | null = testing
    ? { kind: 'testing', text: t('setAiTesting') }
    : testResults
      ? failed.length === 0
        ? { kind: 'ok', text: t('setAiTestOk') }
        : {
            kind: 'err',
            text: `${blockLabel(failed[0]!)} · ${blockProvider(failed[0]!)}: ${testResults[failed[0]!]?.error || t('setAiTestFail')}`,
          }
      : saved
        ? { kind: 'ok', text: t('setAiSaved') }
        : null

  const providerLabel = (option: { id: string; label: string }) =>
    option.id === 'auto'
      ? t('setAiSearchAuto')
      : option.id === 'disabled'
        ? t('setAiProviderDisabled')
        : option.label

  const providerRow = (
    label: string,
    value: string,
    options: { id: string; label: string }[],
    onPick: (id: string) => void,
  ) => (
    <div className="set-field">
      <div className="set-field-text">
        <label className="set-field-label">{t('setAiProvider')}</label>
      </div>
      <Dropdown
        className="set-dd"
        value={value}
        ariaLabel={label}
        options={options.map((c) => ({
          value: c.id,
          label: providerLabel(c),
          render: (
            <>
              <ProviderLogo id={c.id} />
              {providerLabel(c)}
            </>
          ),
        }))}
        onPick={onPick}
      />
    </div>
  )

  const modelRow = (
    id: string,
    models: string[],
    fallback: string,
    value: string,
    onChange: (v: string) => void,
  ) => (
    <div className="set-field">
      <div className="set-field-text">
        <label className="set-field-label" htmlFor={id}>
          {t('setAiModelId')}
        </label>
      </div>
      {models.length > 0 ? (
        <Dropdown
          className="set-dd"
          value={value || fallback}
          ariaLabel={t('setAiModelId')}
          options={models.map((m) => ({ value: m, label: m }))}
          onPick={onChange}
        />
      ) : (
        <input
          id={id}
          className="set-input"
          type="text"
          value={value}
          placeholder="model-id"
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  )

  const keyRow = (
    id: string,
    value: string,
    placeholder: string,
    onChange: (v: string) => void,
  ) => (
    <div className="set-field">
      <div className="set-field-text">
        <div className="set-field-stack">
          <label className="set-field-label" htmlFor={id}>
            {t('setAiApiKey')}
          </label>
          <div className="set-field-desc">{t('setAiKeyHint')}</div>
        </div>
      </div>
      <input
        id={id}
        className="set-input"
        type="password"
        value={value === REDACTED_AI_KEY ? '' : value}
        placeholder={value === REDACTED_AI_KEY ? s('Saved key · enter a replacement') : placeholder}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value.trim())}
      />
      {value === REDACTED_AI_KEY && (
        <button type="button" className="set-btn" onClick={() => onChange('')}>
          {s('Remove saved key')}
        </button>
      )}
    </div>
  )

  /** a plain text row with an i18n label; used for the decision-endpoint extra fields */
  const textRow = (
    id: string,
    labelKey: StringKey,
    value: string,
    placeholder: string,
    onChange: (v: string) => void,
  ) => (
    <div className="set-field">
      <div className="set-field-text">
        <div className="set-field-stack">
          <label className="set-field-label" htmlFor={id}>
            {t(labelKey)}
          </label>
        </div>
      </div>
      <input
        id={id}
        className="set-input"
        type="text"
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value.trim())}
      />
    </div>
  )

  const baseUrlRow = (
    id: string,
    meta: AiMediaProviderMeta,
    value: string,
    onChange: (v: string) => void,
  ) => (
    <div className="set-field">
      <div className="set-field-text">
        <div className="set-field-stack">
          <label className="set-field-label" htmlFor={id}>
            {t('setAiBaseUrl')}
          </label>
          {!meta.needsBaseUrl && <div className="set-field-desc">{t('setAiBaseUrlHint')}</div>}
        </div>
      </div>
      <input
        id={id}
        className="set-input"
        type="text"
        value={value}
        placeholder={meta.needsBaseUrl ? 'https://…/v1' : meta.defaultBaseUrl}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value.trim())}
      />
    </div>
  )

  /** one media block: provider → model → key → base URL (key/base URL shared per vendor) */
  const mediaBlock = (cap: Exclude<Capability, 'search'>) => {
    const title =
      cap === 'image'
        ? t('setAiCapImage')
        : cap === 'analysis'
          ? t('setAiCapAnalysis')
          : t('setAiCapVideo')
    const options = mediaCatalog.filter(
      (m) =>
        m.id === 'disabled' ||
        (cap === 'image'
          ? !!m.imageProtocol
          : cap === 'video'
            ? !!m.analysisProtocol && m.videoAnalysis
            : !!m.analysisProtocol),
    )
    const current =
      cap === 'image'
        ? media.imageProvider
        : cap === 'video'
          ? media.videoAnalysisProvider
          : media.analysisProvider
    const meta = options.find((m) => m.id === current) ?? options[0]!
    const id = meta.id
    const config = mediaConfigOf(id)
    const pick = (next: string) => {
      const p = next as AiMediaProviderId
      setMedia(
        cap === 'image'
          ? { ...media, imageProvider: p }
          : cap === 'video'
            ? { ...media, videoAnalysisProvider: p }
            : { ...media, analysisProvider: p },
      )
    }
    const modelField = cap === 'image' ? 'imageModel' : 'analysisModel'
    return (
      <section key={cap}>
        {subhead(cap, title)}
        {providerRow(title, id, options, pick)}
        <div className="set-field-desc set-ai-note">{meta.description}</div>
        {id !== 'disabled' && (
          <>
            {modelRow(
              `set-ai-${cap}-model`,
              cap === 'image' ? meta.imageModels : meta.analysisModels,
              cap === 'image' ? meta.defaultImageModel : meta.defaultAnalysisModel,
              config[modelField],
              (m) => updateMediaConfig(id, { [modelField]: m }),
            )}
            {keyRow(`set-ai-${cap}-key`, config.apiKey, meta.keyPlaceholder, (v) =>
              updateMediaConfig(id, { apiKey: v }),
            )}
            {baseUrlRow(`set-ai-${cap}-base-url`, meta, config.baseUrl ?? '', (v) =>
              updateMediaConfig(id, { baseUrl: v }),
            )}
          </>
        )}
      </section>
    )
  }

  const searchMeta = searchCatalog.find((m) => m.id === search.provider)
  const searchKey =
    search.provider === 'auto' ? '' : (search.providers[search.provider]?.apiKey ?? '')

  return (
    <>
      <div className="set-pane-head">
        <h3 className="set-pane-title">{t('setSecAiMedia')}</h3>
        <div className="set-pane-actions">
          <AiStatusPill status={headStatus} />
          <button className="set-btn" disabled={testing || saving} onClick={() => void test()}>
            {t('setAiTest')}
          </button>
          <button className="set-btn primary" disabled={!dirty || testing || saving} onClick={save}>
            {t('setAiSave')}
          </button>
        </div>
      </div>
      {saveError && (
        <p className="nawa-form-error" role="alert">
          {saveError}
        </p>
      )}
      {saveError.includes('AI settings changed') && (
        <button
          className="set-btn"
          disabled={saving || testing}
          onClick={() => setLoadRetry((value) => value + 1)}
        >
          {s('Reload current settings')}
        </button>
      )}
      <fieldset className="set-media-fields" disabled={saving || testing}>
        <div className="set-field-desc set-ai-note">{t('setAiSharedKeyHint')}</div>
        <section>
          {subhead('search', t('setAiCapSearch'))}
          {providerRow(t('setAiCapSearch'), search.provider, searchCatalog, (v) =>
            setSearch({ ...search, provider: v as AiSearchSettings['provider'] }),
          )}
          <div className="set-field-desc set-ai-note">
            {search.provider === 'auto'
              ? t('setAiSearchAutoHint')
              : search.provider === 'parallel'
                ? t('setAiSearchParallelHint')
                : search.provider === 'serply'
                  ? t('setAiSearchSerplyHint')
                  : searchMeta?.imageSearch
                    ? t('setAiSearchSerperHint')
                    : t('setAiSearchTavilyHint')}
          </div>
          {search.provider !== 'auto' &&
            keyRow('set-ai-search-key', searchKey, searchMeta?.keyPlaceholder ?? 'API Key', (v) =>
              setSearch({
                ...search,
                providers: { ...search.providers, [search.provider]: { apiKey: v } },
              }),
            )}
        </section>
        {fileSearch && (
          <section>
            {subhead('rerank', t('setAiCapFileSearch'))}
            <div className="set-field">
              <div className="set-field-text">
                <div className="set-field-stack">
                  <div className="set-field-label">{t('setSearchRerank')}</div>
                  <div className="set-field-desc">{t('setSearchRerankDesc')}</div>
                </div>
              </div>
              <button
                className="set-switch"
                role="switch"
                aria-checked={fileSearch.rerank}
                aria-label={t('setSearchRerank')}
                onClick={() => setFileSearch({ ...fileSearch, rerank: !fileSearch.rerank })}
              />
            </div>
            {fileSearch.rerank && (
              <>
                <div className="set-field">
                  <div className="set-field-text">
                    <label className="set-field-label">{t('setSearchRerankEndpoint')}</label>
                  </div>
                  <Dropdown
                    className="set-dd"
                    value={fileSearch.endpoint}
                    ariaLabel={t('setSearchRerankEndpoint')}
                    options={DECISION_ENDPOINTS}
                    onPick={(v) =>
                      setFileSearch({ ...fileSearch, endpoint: v as DecisionEndpoint })
                    }
                  />
                </div>
                {keyRow(
                  'set-search-jev-key',
                  fileSearch.keys[fileSearch.endpoint],
                  fileSearch.endpoint === 'openrouter' ? 'sk-or-…' : 'API Key',
                  (v) =>
                    setFileSearch({
                      ...fileSearch,
                      keys: { ...fileSearch.keys, [fileSearch.endpoint]: v },
                    }),
                )}
                {fileSearch.endpoint === 'custom' && (
                  <>
                    {textRow(
                      'set-search-jev-url',
                      'setSearchRerankCustomUrl',
                      fileSearch.customBaseUrl,
                      'http://127.0.0.1:8009/v1/systemone',
                      (v) => setFileSearch({ ...fileSearch, customBaseUrl: v }),
                    )}
                    {textRow(
                      'set-search-jev-model',
                      'setSearchRerankCustomModel',
                      fileSearch.customModel,
                      'kev-latest',
                      (v) => setFileSearch({ ...fileSearch, customModel: v }),
                    )}
                  </>
                )}
                {fileSearch.endpoint === 'cloudflare' && (
                  <>
                    {textRow(
                      'set-search-jev-account',
                      'setSearchRerankAccount',
                      fileSearch.cloudflareAccountId,
                      '',
                      (v) => setFileSearch({ ...fileSearch, cloudflareAccountId: v }),
                    )}
                    {textRow(
                      'set-search-jev-cf-model',
                      'setSearchRerankCustomModel',
                      fileSearch.cloudflareModel,
                      '@cf/cloudflare/clef',
                      (v) => setFileSearch({ ...fileSearch, cloudflareModel: v }),
                    )}
                  </>
                )}
              </>
            )}
          </section>
        )}
        {mediaBlock('image')}
        {mediaBlock('analysis')}
        {mediaBlock('video')}
      </fieldset>
    </>
  )
}

interface AiStatus {
  kind: 'testing' | 'ok' | 'err'
  text: string
}

/** colored feedback pill in the AI pane header: spinner while testing, then success/error */
function AiStatusPill({ status }: { status: AiStatus | null }) {
  if (!status) return null
  return (
    <span
      className={`set-ai-status ${status.kind}`}
      role="status"
      // error text (HTTP body, network message) can be long — full text via native tooltip
      title={status.kind === 'err' ? status.text : undefined}
    >
      {status.kind === 'testing' ? (
        <span className="set-ai-spin" aria-hidden="true" />
      ) : status.kind === 'ok' ? (
        <FluentIcon name="CheckmarkCircle" size={14} className="set-ai-status-icon" />
      ) : (
        <FluentIcon name="ErrorCircle" size={14} className="set-ai-status-icon" />
      )}
      <span className="set-ai-status-text">{status.text}</span>
    </span>
  )
}

export interface SettingsModalProps {
  /** Lets a shared shell close button use the same unsaved-change guard. */
  closeRequestRef?: Ref<() => void>
  presentation?: 'modal' | 'panel' | 'window'
  visible?: boolean
  initialSection?: SettingsSection
  onClose: () => void
  /** Keeps the native settings window's close guard in sync with every visited tab. */
  onStateChange?: (state: SettingsWindowState) => void
  /** Clears a native close/quit request when the user keeps editing or an operation blocks close. */
  onCloseCancelled?: () => void
  /** the decision-model search settings were saved; the home search re-judges or drops its current order */
  onFileSearchChange?: () => void
  /** an installed skill is older than the bundled one: dot on the Integrations entry */
  skillUpdateDue?: boolean
  onSkillUpdateDue?: (due: boolean) => void
  /** open on this section / block instead of the account page */
  target?: SettingsTarget | null
}

export function SettingsModal({
  closeRequestRef,
  presentation = 'modal',
  visible = true,
  initialSection = 'general',
  onClose,
  onStateChange,
  onCloseCancelled,
  onFileSearchChange,
  skillUpdateDue: updateDue = false,
  onSkillUpdateDue,
  target,
}: SettingsModalProps) {
  const { lang, setLang, t } = useI18n()
  const copy = settingsCopy[lang]
  const id = useId()
  const { s, dir } = useSidebarText()
  const [search, setSearch] = useState('')
  const [section, setSection] = useState<SettingsSection>(target?.section ?? initialSection)
  const [visited, setVisited] = useState<Set<SettingsSection>>(
    () => new Set([target?.section ?? initialSection]),
  )
  const [embeddingRequest, setEmbeddingRequest] = useState(0)
  const [activities, setActivities] = useState<Record<string, PanelActivity>>({})
  const [preferenceError, setPreferenceError] = useState<'saveError' | 'loadError' | null>(null)
  const [savingPreferences, setSavingPreferences] = useState(0)
  const [closeAfterSave, setCloseAfterSave] = useState<SettingsSection | null>(null)
  const [closePrompt, setClosePrompt] = useState(false)
  const keepEditing = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (closePrompt) {
      keepEditing.current?.focus()
    } else if (returnFocus.current) {
      returnFocus.current.focus()
      returnFocus.current = null
    }
  }, [closePrompt])
  const closePromptRef = useRef(closePrompt)
  closePromptRef.current = closePrompt
  const closeCancelledRef = useRef(onCloseCancelled)
  closeCancelledRef.current = onCloseCancelled
  const modal = useRef<HTMLDivElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  const scrollPositions = useRef<Partial<Record<SettingsSection, number>>>({})
  const activeSection = useRef(section)
  activeSection.current = section
  const chooseSection = useCallback((next: SettingsSection) => {
    if (pane.current) scrollPositions.current[activeSection.current] = pane.current.scrollTop
    setSearch('')
    setSection(next)
    setVisited((previous) => new Set([...previous, next]))
    if (closePromptRef.current) closeCancelledRef.current?.()
    setClosePrompt(false)
  }, [])
  useLayoutEffect(() => {
    const element = pane.current
    if (element) element.scrollTop = scrollPositions.current[section] ?? 0
    modal.current
      ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [section])
  const publish = useCallback((_tab: unknown, source: string, activity: PanelActivity | null) => {
    setActivities((previous) => {
      if (!activity) {
        if (!previous[source]) return previous
        const next = { ...previous }
        delete next[source]
        return next
      }
      if (
        previous[source]?.kind === activity.kind &&
        previous[source]?.text === activity.text &&
        previous[source]?.dirty === activity.dirty
      )
        return previous
      return { ...previous, [source]: activity }
    })
  }, [])
  const operationBusy = Object.values(activities).some((activity) => activity.kind === 'busy')
  const busy = savingPreferences > 0 || operationBusy
  const dirty = Object.values(activities).some(
    (activity) => activity.dirty || activity.kind === 'unsaved',
  )
  // Publish in the same commit as the close handler. Otherwise a native close
  // can see a settled renderer while the main process still sees a pending write.
  useLayoutEffect(() => {
    onStateChange?.({ busy, dirty, section })
  }, [busy, dirty, section, onStateChange])
  const requestClose = useCallback(() => {
    if (operationBusy) {
      onCloseCancelled?.()
      return
    }
    if (savingPreferences) {
      setCloseAfterSave(section)
      return
    }
    if (dirty) {
      if (!closePromptRef.current && document.activeElement instanceof HTMLElement)
        returnFocus.current = document.activeElement
      setClosePrompt(true)
    } else onClose()
  }, [operationBusy, savingPreferences, section, dirty, onClose, onCloseCancelled])
  // A native close can arrive between picking a preference and its write
  // completing. Publish the settled state before continuing that same close.
  useEffect(() => {
    if (!closeAfterSave || (savingPreferences && closeAfterSave === section)) return
    setCloseAfterSave(null)
    if (preferenceError || closeAfterSave !== section) onCloseCancelled?.()
    else requestClose()
  }, [closeAfterSave, savingPreferences, section, preferenceError, requestClose, onCloseCancelled])
  const closeRef = useRef(requestClose)
  closeRef.current = requestClose
  useImperativeHandle(closeRequestRef, () => requestClose, [requestClose])
  const knowledgeLabel = copy.filesSearch
  const skillLibrary = useChatSkills()
  const sectionLabel = (value: SettingsSection) => {
    if (value === 'appearance') return appearanceStrings[lang].title
    if (value === 'chat') return copy.chatAgents
    if (value === 'privacy') return copy.privacy
    if (value === 'connections') return connectionsNavigationCopy[lang].categoryLabel
    const entry = SECTIONS.find((item) => item.id === value)!
    return entry.labelKey ? t(entry.labelKey) : knowledgeLabel
  }
  const models = localModelStrings[lang]
  const searchTerms: Record<SettingsSection, string[]> = {
    general: [t('language'), t('saveLocation'), t('setDefaultApp'), t('setAutoSave')],
    appearance: [
      t('theme'),
      t('documentTheme'),
      copy.pattern,
      appearanceStrings[lang].patternStyle,
    ],
    chat: [t('setAiPanelSide'), t('setAiFontSize'), t('setAiSpellcheck'), t('setAiOpenInNewDocs')],
    aiModel: [
      models.tabCloud,
      models.tabLocal,
      models.tabSetup,
      models.embeddingModel,
      models.chatModel,
      models.downloadModel,
      'llama.cpp',
      'GGUF',
      'API',
    ],
    aiMedia: [
      t('setAiCapImage'),
      t('setAiCapAnalysis'),
      t('setAiCapVideo'),
      t('setAiCapSearch'),
      t('setAiCapFileSearch'),
    ],
    knowledge: [
      s('Knowledge'),
      s('Table analysis'),
      s('Table preparation'),
      s('Advanced analysis settings'),
    ],
    connections: ['Google', 'Gmail', 'Drive', 'Microsoft', 'Outlook', 'OneDrive', 'Teams'],
    integrations: [
      computerLabels[lang].title,
      'MCP',
      'CLI',
      'DeskDive',
      'Playwright',
      'Cua Driver',
    ],
    privacy: [t('setAnalytics')],
    about: [t('versionLabel'), t('updateChannel')],
  }
  const needle = search.trim().toLocaleLowerCase()
  const matches = SECTIONS.flatMap(({ id }) => {
    const term = [sectionLabel(id), ...searchTerms[id]].find((label) =>
      label.toLocaleLowerCase().includes(needle),
    )
    return term ? [{ id, term }] : []
  })
  const openMatch = (next: SettingsSection) => {
    chooseSection(next)
    requestAnimationFrame(() => {
      modal.current?.querySelector<HTMLButtonElement>('.set-nav-item.active')?.focus()
    })
  }
  const activitySection = (source: string): SettingsSection => {
    if (source === 'connections' || source.startsWith('connections-')) return 'connections'
    if (source === 'media-settings') return 'aiMedia'
    if (source === 'analysis-settings') return 'knowledge'
    if (source === 'appearance-settings') return 'appearance'
    if (['integrations', 'agent-mcp-settings', 'mcp-server-settings'].includes(source))
      return 'integrations'
    return 'aiModel'
  }
  const sectionActivity = (value: SettingsSection) => {
    const priority = { busy: 0, error: 1, attention: 2, unsaved: 3 }
    return Object.entries(activities)
      .filter(([source]) => activitySection(source) === value)
      .map(([, activity]) => activity)
      .sort((a, b) => priority[a.kind] - priority[b.kind])[0]
  }
  useEffect(() => {
    if (target) chooseSection(target.section)
  }, [target, chooseSection])
  const [theme, setTheme] = useState<UiTheme>('system')
  const [docTheme, setDocTheme] = useState<DocTheme>('follow')
  const [saveDir, setSaveDir] = useState('')
  const [analyticsOn, setAnalyticsOn] = useState(true)
  const [analyticsSaving, setAnalyticsSaving] = useState(false)
  const [autoSaveOn, setAutoSaveOn] = useState(false)
  const [defaultApp, setDefaultApp] = useState<DefaultAppStatus | null>(null)
  const [defaultAppBusy, setDefaultAppBusy] = useState(false)
  const [defaultAppFailed, setDefaultAppFailed] = useState(false)
  const [aiPrefs, setAiPrefs] = useState<AiPanelPrefs>(DEFAULT_AI_PANEL_PREFS)
  const [channel, setChannel] = useState<'stable' | 'beta'>('stable')
  const [appVersion, setAppVersion] = useState('')
  const [updateState, setUpdateState] = useState<UpdateUiState | null>(null)
  const onIntegrationStatus = useCallback(
    (status: Parameters<typeof skillUpdateDue>[0]) => {
      onSkillUpdateDue?.(skillUpdateDue(status))
    },
    [onSkillUpdateDue],
  )

  useEffect(() => {
    let alive = true
    const load = <T,>(promise: Promise<T> | undefined, apply: (value: T) => void) => {
      void promise
        ?.then((value) => {
          if (alive) apply(value)
        })
        .catch(() => {
          if (alive) setPreferenceError('loadError')
        })
    }
    load(window.aiOffice.getTheme?.(), setTheme)
    load(window.aiOffice.getDocumentTheme?.(), setDocTheme)
    load(window.aiOffice.getDefaultSaveDir?.(), (dir) => {
      if (dir) setSaveDir(dir)
    })
    load(window.aiOffice.getAnalyticsEnabled?.(), (on) => setAnalyticsOn(on !== false))
    load(window.aiOffice.getAutoSaveDefault?.(), (value) => setAutoSaveOn(value.on))
    load(window.aiOffice.getDefaultAppStatus?.(), setDefaultApp)
    load(window.aiOffice.getAiPanelPrefs?.(), setAiPrefs)
    load(window.aiOffice.getUpdateChannel?.(), setChannel)
    load(window.aiOffice.getAppVersion?.(), (version) => {
      if (version) setAppVersion(version)
    })
    // a rejected invoke (main process not ready, a shell whose preload does
    // not expose the channel) must not surface as an unhandled rejection;
    // without a known state the About row simply stays hidden
    void window.aiOffice
      .getUpdateState?.()
      .then((s) => {
        if (alive) setUpdateState(s)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  // Settings can remain open while another chat or editor changes the shared preferences.
  useEffect(() => {
    const offPrefs = window.aiOffice.onAiPanelPrefsChanged?.(setAiPrefs)
    const offTheme = window.aiOffice.onThemeChanged?.(setTheme)
    const offDocumentTheme = window.aiOffice.onDocumentThemeChanged?.(setDocTheme)
    return () => {
      offPrefs?.()
      offTheme?.()
      offDocumentTheme?.()
    }
  }, [])

  // live update state: the About row offers the update as soon as one is known
  useEffect(() => {
    const off = window.aiOffice.onUpdateStateChanged?.((s) => setUpdateState(s))
    return () => off?.()
  }, [])

  useEffect(() => {
    if (!visible) return
    const element = modal.current!
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const siblings: HTMLElement[] = []
    let branch: HTMLElement = element.parentElement!
    while (presentation === 'modal' && branch.parentElement) {
      siblings.push(
        ...[...branch.parentElement.children].filter(
          (node): node is HTMLElement => node instanceof HTMLElement && node !== branch,
        ),
      )
      branch = branch.parentElement
    }
    const inert = siblings.map((node) => [node, node.inert] as const)
    inert.forEach(([node]) => {
      node.inert = true
    })
    element.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (document.querySelector('dialog[open]')) return
      if (e.key === 'Escape') {
        if (
          presentation === 'panel' &&
          (!(e.target instanceof Node) || !element.contains(e.target))
        )
          return
        e.preventDefault()
        if (closePromptRef.current) {
          setClosePrompt(false)
          closeCancelledRef.current?.()
        } else closeRef.current()
      }
      if (e.key !== 'Tab' || (presentation !== 'modal' && !closePromptRef.current)) return
      const controls = [
        ...element.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]',
        ),
      ].filter(
        (node) =>
          node.tabIndex >= 0 && !node.closest('[inert]') && node.getClientRects().length > 0,
      )
      const first = controls[0],
        last = controls.at(-1)
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last?.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first?.focus()
      }
    }
    window.addEventListener('keydown', handler)
    return () => {
      window.removeEventListener('keydown', handler)
      inert.forEach(([node, value]) => {
        node.inert = value
      })
      if (
        previous?.isConnected &&
        (presentation === 'modal' ||
          document.activeElement === document.body ||
          element.contains(document.activeElement))
      )
        previous.focus()
    }
  }, [presentation, visible])

  // A rejected write must leave both the displayed choice and its persisted value intact.
  const savePreference = async (persist: () => Promise<void | boolean>) => {
    setPreferenceError(null)
    setSavingPreferences((count) => count + 1)
    try {
      if ((await persist()) === false) setPreferenceError('saveError')
    } catch {
      setPreferenceError('saveError')
    } finally {
      setSavingPreferences((count) => count - 1)
    }
  }

  const applyTheme = (next: UiTheme) => {
    void savePreference(async () => {
      await window.aiOffice.setTheme(next)
      setTheme(next)
      if (next === 'system') document.documentElement.removeAttribute('data-theme')
      else document.documentElement.setAttribute('data-theme', next)
    })
  }

  const applyDocumentTheme = (next: DocTheme) => {
    void savePreference(async () => {
      await window.aiOffice.setDocumentTheme(next)
      setDocTheme(next)
    })
  }

  const updateAiPrefs = (patch: Partial<AiPanelPrefs>) => {
    void savePreference(async () => setAiPrefs(await window.aiOffice.setAiPanelPrefs(patch)))
  }

  const changeSaveDir = () => {
    void savePreference(async () => {
      const dir = await window.aiOffice.pickDefaultSaveDir()
      if (dir) setSaveDir(dir)
    })
  }

  // Windows only opens the system page; re-read ownership when the user comes back
  useEffect(() => {
    if (!defaultApp?.manualOnly) return
    const refresh = () => {
      void window.aiOffice.getDefaultAppStatus?.().then(setDefaultApp)
    }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [defaultApp?.manualOnly])

  const claimDefaultApp = () => {
    setDefaultAppBusy(true)
    setDefaultAppFailed(false)
    void window.aiOffice
      .setDefaultApp()
      .then((st) => {
        setDefaultApp(st)
        if (!st.manualOnly && st.state !== 'default') setDefaultAppFailed(true)
      })
      .catch(() => setDefaultAppFailed(true))
      .finally(() => setDefaultAppBusy(false))
  }

  const defaultAppDesc = (() => {
    if (!defaultApp) return ''
    if (defaultAppFailed) return t('setDefaultAppFailed')
    if (defaultApp.state === 'default') return t('setDefaultAppIs')
    if (defaultApp.state === 'other' && defaultApp.others.length > 0)
      return t('setDefaultAppOther', { app: defaultApp.others.join(', ') })
    return t('setDefaultAppDesc')
  })()

  return (
    <PanelActivityContext.Provider value={publish}>
      <div
        className={
          presentation === 'modal'
            ? 'set-overlay'
            : presentation === 'window'
              ? 'set-window-host'
              : 'set-panel-host'
        }
        hidden={!visible}
        dir={dir}
        onMouseDown={(e) => {
          if (presentation === 'modal' && e.target === e.currentTarget) requestClose()
        }}
      >
        <div
          ref={modal}
          className={`set-dialog${presentation === 'modal' ? '' : ` set-${presentation}`}`}
          role={presentation === 'modal' ? 'dialog' : 'region'}
          aria-modal={presentation === 'modal' ? true : undefined}
          aria-label={t('settings')}
        >
          {presentation === 'window' ? (
            <div className="set-window-caption">
              <span aria-hidden="true">{t('settings')}</span>
              <WindowControls />
            </div>
          ) : (
            <div className="set-header" inert={closePrompt}>
              <h2 className="set-title">{t('settings')}</h2>
              <div
                className="set-search"
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setSearch('')
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && search) {
                    event.preventDefault()
                    event.stopPropagation()
                    setSearch('')
                  }
                }}
              >
                <input
                  type="search"
                  className="set-input"
                  value={search}
                  aria-label={explorerText(lang)('searchSettings')}
                  placeholder={explorerText(lang)('searchSettings')}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && needle && matches.length) {
                      event.preventDefault()
                      openMatch(matches[0].id)
                    }
                  }}
                />
                {needle && (
                  <div className="set-search-results">
                    {!matches.length && <p role="status">{explorerText(lang)('noSettings')}</p>}
                    {matches.map((match) => (
                      <button type="button" key={match.id} onClick={() => openMatch(match.id)}>
                        {sectionLabel(match.id)}
                        {match.term !== sectionLabel(match.id) ? ' · ' + match.term : ''}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                className="set-close"
                disabled={operationBusy}
                onClick={requestClose}
                aria-label={copy.close}
                title={busy ? copy.working : copy.close}
              >
                <FluentIcon name="Dismiss" size={14} />
              </button>
            </div>
          )}
          <div className="set-body" inert={closePrompt}>
            <div
              className="set-nav"
              role="tablist"
              aria-label={copy.categories}
              aria-orientation={presentation === 'modal' ? 'horizontal' : 'vertical'}
              onKeyDown={(event) => {
                if (event.altKey || event.ctrlKey || event.metaKey) return
                const controls = [
                  ...event.currentTarget.querySelectorAll<HTMLButtonElement>('.set-nav-item'),
                ]
                const index = controls.indexOf(event.target as HTMLButtonElement)
                if (index < 0) return
                // Window/panel presentations run the tabs down a sidebar;
                // the modal card keeps the horizontal strip.
                const vertical = presentation !== 'modal'
                const forward = vertical
                  ? event.key === 'ArrowDown' || event.key === 'ArrowRight'
                  : event.key === (dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight')
                const backward = vertical
                  ? event.key === 'ArrowUp' || event.key === 'ArrowLeft'
                  : event.key === (dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft')
                const next =
                  event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? controls.length - 1
                      : forward
                        ? (index + 1) % controls.length
                        : backward
                          ? (index - 1 + controls.length) % controls.length
                          : -1
                if (next < 0) return
                event.preventDefault()
                chooseSection(SECTIONS[next].id)
                controls[next]?.focus({ preventScroll: true })
              }}
            >
              {SECTIONS.map((item) => {
                const activity = sectionActivity(item.id)
                return (
                  <button
                    type="button"
                    id={`${id}-${item.id}`}
                    key={item.id}
                    className={`set-nav-item${section === item.id ? ' active' : ''}`}
                    role="tab"
                    data-section={item.id}
                    aria-selected={section === item.id}
                    aria-controls={`${id}-panel-${item.id}`}
                    aria-describedby={activity ? `${id}-${item.id}-activity` : undefined}
                    tabIndex={section === item.id ? 0 : -1}
                    title={copy.sections[item.id]}
                    onClick={() => chooseSection(item.id)}
                  >
                    <SectionIcon id={item.id} />
                    <span className="set-nav-label">{sectionLabel(item.id)}</span>
                    {activity ? (
                      <span
                        id={`${id}-${item.id}-activity`}
                        className={`set-nav-activity is-${activity.kind}`}
                        role="img"
                        aria-label={`${copy.states[activity.kind]}: ${activity.text}`}
                        title={activity.text}
                      />
                    ) : item.id === 'integrations' && updateDue ? (
                      <span className="set-nav-dot" role="img" aria-label={t('intgUpdateDue')} />
                    ) : null}
                  </button>
                )
              })}
            </div>
            <div className="set-pane" ref={pane}>
              <div
                role="tabpanel"
                id={`${id}-panel-connections`}
                aria-labelledby={`${id}-connections`}
                tabIndex={0}
                hidden={section !== 'connections'}
              >
                {visited.has('connections') && (
                  <Suspense
                    fallback={
                      <p className="set-section-intro" role="status">
                        {connectionsNavigationCopy[lang].loading}
                      </p>
                    }
                  >
                    <ConnectionsSettings />
                  </Suspense>
                )}
              </div>
              <div
                role="tabpanel"
                id={`${id}-panel-aiModel`}
                aria-labelledby={`${id}-aiModel`}
                tabIndex={0}
                hidden={section !== 'aiModel'}
              >
                {visited.has('aiModel') && (
                  <LocalModelsSettings
                    chat={<AiModelPane t={t} embedded />}
                    applyBlocked={!!activities.settings || !!activities['search-settings']}
                    openEmbeddingRequest={embeddingRequest}
                  />
                )}
              </div>
              <div
                role="tabpanel"
                id={`${id}-panel-aiMedia`}
                aria-labelledby={`${id}-aiMedia`}
                tabIndex={0}
                hidden={section !== 'aiMedia'}
              >
                {visited.has('aiMedia') && (
                  <AiMediaPane
                    t={t}
                    onFileSearchChange={onFileSearchChange}
                    focusBlock={section === 'aiMedia' ? target?.block : undefined}
                    focusRequest={target}
                  />
                )}
              </div>
              <div
                role="tabpanel"
                id={`${id}-panel-knowledge`}
                aria-labelledby={`${id}-knowledge`}
                tabIndex={0}
                hidden={section !== 'knowledge'}
              >
                {visited.has('knowledge') && (
                  <KnowledgeSettings
                    onOpenModels={() => {
                      chooseSection('aiModel')
                      setEmbeddingRequest((value) => value + 1)
                    }}
                  />
                )}
              </div>
              <div
                role="tabpanel"
                id={`${id}-panel-general`}
                aria-labelledby={`${id}-general`}
                tabIndex={0}
                hidden={section !== 'general'}
              >
                {visited.has('general') && (
                  <>
                    <h3 className="set-pane-title">{sectionLabel('general')}</h3>{' '}
                    <div className="set-field">
                      <div className="set-field-text">
                        <label className="set-field-label">{t('language')}</label>
                      </div>
                      <Dropdown
                        className="set-dd"
                        value={lang}
                        ariaLabel={t('language')}
                        options={LANG_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label: opt.label,
                        }))}
                        onPick={(v) => void savePreference(() => setLang(v as typeof lang))}
                      />
                    </div>
                    <h4 className="set-group-title">{copy.files}</h4>
                    {defaultApp && defaultApp.state !== 'unsupported' && (
                      <div className="set-field">
                        <div className="set-field-text">
                          <div className="set-field-stack">
                            <div className="set-field-label">{t('setDefaultApp')}</div>
                            <div className="set-field-desc">{defaultAppDesc}</div>
                          </div>
                        </div>
                        <button
                          className="set-btn"
                          disabled={defaultAppBusy || defaultApp.state === 'default'}
                          onClick={claimDefaultApp}
                        >
                          {defaultApp.manualOnly
                            ? t('setDefaultAppOpenSettings')
                            : t('setDefaultAppSet')}
                        </button>
                      </div>
                    )}
                    <Field
                      label={t('saveLocation')}
                      value={saveDir || '—'}
                      valueTitle={saveDir}
                      action={
                        <button className="set-btn" onClick={changeSaveDir}>
                          {t('setChange')}
                        </button>
                      }
                    />
                    <div className="set-field">
                      <div className="set-field-text">
                        <div className="set-field-stack">
                          <div className="set-field-label">{t('setAutoSave')}</div>
                          <div className="set-field-desc">{t('setAutoSaveDesc')}</div>
                        </div>
                      </div>
                      <button
                        className="set-switch"
                        role="switch"
                        aria-checked={autoSaveOn}
                        aria-label={t('setAutoSave')}
                        onClick={() => {
                          const next = !autoSaveOn
                          void savePreference(async () => {
                            await window.aiOffice.setAutoSaveDefault(next)
                            setAutoSaveOn(next)
                          })
                        }}
                      />
                    </div>
                  </>
                )}
              </div>
              <div
                role="tabpanel"
                id={`${id}-panel-appearance`}
                aria-labelledby={`${id}-appearance`}
                tabIndex={0}
                hidden={section !== 'appearance'}
              >
                {visited.has('appearance') && (
                  <>
                    <h3 className="set-pane-title">{sectionLabel('appearance')}</h3>{' '}
                    <div className="set-field">
                      <div className="set-field-text">
                        <label className="set-field-label">{t('theme')}</label>
                      </div>
                      <Dropdown
                        className="set-dd"
                        value={theme}
                        ariaLabel={t('theme')}
                        options={THEME_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label: t(opt.labelKey),
                        }))}
                        onPick={(v) => applyTheme(v as UiTheme)}
                      />
                    </div>
                    <div className="set-field">
                      <div className="set-field-text">
                        <label className="set-field-label">{t('documentTheme')}</label>
                      </div>
                      <Dropdown
                        className="set-dd"
                        value={docTheme}
                        ariaLabel={t('documentTheme')}
                        options={DOC_THEME_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label: t(opt.labelKey),
                        }))}
                        onPick={(v) => applyDocumentTheme(v as DocTheme)}
                      />
                    </div>
                    <details className="set-disclosure set-pattern-disclosure">
                      <summary>{copy.pattern}</summary>
                      <AppearanceSettings />
                    </details>
                  </>
                )}
              </div>
              <div
                role="tabpanel"
                id={`${id}-panel-chat`}
                aria-labelledby={`${id}-chat`}
                tabIndex={0}
                hidden={section !== 'chat'}
              >
                {visited.has('chat') && (
                  <>
                    <h3 className="set-pane-title">{sectionLabel('chat')}</h3>
                    <ChatSkillsMenu lang={lang} draft={skillLibrary} managing />{' '}
                    <div className="set-field">
                      <div className="set-field-text">
                        <label className="set-field-label">{t('setAiPanelSide')}</label>
                      </div>
                      <Dropdown
                        className="set-dd"
                        value={aiPanelPhysicalSide(aiPrefs.side, lang === 'ar' ? 'rtl' : 'ltr')}
                        ariaLabel={t('setAiPanelSide')}
                        options={[
                          { value: 'left', label: t('aiPanelSideLeft') },
                          { value: 'right', label: t('aiPanelSideRight') },
                        ]}
                        onPick={(side) =>
                          updateAiPrefs({
                            side: aiPanelPhysicalSide(
                              side as AiPanelSide,
                              lang === 'ar' ? 'rtl' : 'ltr',
                            ),
                          })
                        }
                      />
                    </div>
                    <div className="set-field">
                      <div className="set-field-text">
                        <label className="set-field-label">{t('setAiFontSize')}</label>
                      </div>
                      {aiPrefs.fontSize === 'custom' && (
                        <CustomFontSizeInput
                          value={aiPrefs.customFontSize}
                          label={t('aiFontSizeCustom')}
                          onCommit={(px) => updateAiPrefs({ customFontSize: px })}
                        />
                      )}
                      <Dropdown
                        className="set-dd"
                        value={aiPrefs.fontSize}
                        ariaLabel={t('setAiFontSize')}
                        options={AI_FONT_SIZE_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label: t(opt.labelKey),
                        }))}
                        onPick={(v) => {
                          const fontSize = v as AiFontSize
                          // start the custom size from the preset being left so nothing jumps
                          updateAiPrefs(
                            fontSize === 'custom' && aiPrefs.fontSize !== 'custom'
                              ? { fontSize, customFontSize: aiPanelFontPx(aiPrefs) }
                              : { fontSize },
                          )
                        }}
                      />
                    </div>
                    <div className="set-field">
                      <div className="set-field-text">
                        <div className="set-field-stack">
                          <div className="set-field-label">{t('setAiSpellcheck')}</div>
                          <div className="set-field-desc">{t('setAiSpellcheckDesc')}</div>
                        </div>
                      </div>
                      <button
                        className="set-switch"
                        role="switch"
                        aria-checked={aiPrefs.spellcheck}
                        aria-label={t('setAiSpellcheck')}
                        onClick={() => updateAiPrefs({ spellcheck: !aiPrefs.spellcheck })}
                      />
                    </div>
                    <div className="set-field">
                      <div className="set-field-text">
                        <div className="set-field-stack">
                          <div className="set-field-label">{t('setAiOpenInNewDocs')}</div>
                          <div className="set-field-desc">{t('setAiOpenInNewDocsDesc')}</div>
                        </div>
                      </div>
                      <button
                        className="set-switch"
                        role="switch"
                        aria-checked={aiPrefs.openInNewDocs}
                        aria-label={t('setAiOpenInNewDocs')}
                        onClick={() => updateAiPrefs({ openInNewDocs: !aiPrefs.openInNewDocs })}
                      />
                    </div>
                    <button
                      className="set-btn"
                      type="button"
                      onClick={() => chooseSection('integrations')}
                    >
                      {computerLabels[lang].title} → {t('setSecIntegrations')}
                    </button>
                  </>
                )}
              </div>
              <div
                role="tabpanel"
                id={`${id}-panel-privacy`}
                aria-labelledby={`${id}-privacy`}
                tabIndex={0}
                hidden={section !== 'privacy'}
              >
                {visited.has('privacy') && (
                  <>
                    <h3 className="set-pane-title">{sectionLabel('privacy')}</h3>{' '}
                    <div className="set-field">
                      <div className="set-field-text">
                        <div className="set-field-stack">
                          <div className="set-field-label">{t('setAnalytics')}</div>
                          <div className="set-field-desc">{t('setAnalyticsDesc')}</div>
                        </div>
                      </div>
                      <button
                        className="set-switch"
                        role="switch"
                        aria-checked={analyticsOn}
                        aria-label={t('setAnalytics')}
                        disabled={analyticsSaving}
                        onClick={() => {
                          const next = !analyticsOn
                          setAnalyticsSaving(true)
                          void savePreference(async () => {
                            const persisted = await window.aiOffice.setAnalyticsEnabled(next)
                            if (persisted) setAnalyticsOn(next)
                            return persisted
                          }).finally(() => setAnalyticsSaving(false))
                        }}
                      />
                    </div>
                  </>
                )}
              </div>
              <div
                role="tabpanel"
                id={`${id}-panel-integrations`}
                aria-labelledby={`${id}-integrations`}
                tabIndex={0}
                hidden={section !== 'integrations'}
              >
                <PanelVisibility.Provider value={visible && section === 'integrations'}>
                  {visited.has('integrations') && (
                    <IntegrationsPane t={t} onStatus={onIntegrationStatus} />
                  )}
                </PanelVisibility.Provider>
              </div>
              <div
                role="tabpanel"
                id={`${id}-panel-about`}
                aria-labelledby={`${id}-about`}
                tabIndex={0}
                hidden={section !== 'about'}
              >
                {visited.has('about') && (
                  <>
                    <h3 className="set-pane-title">{t('setSecAbout')}</h3>
                    <Field label={t('versionLabel')} value={appVersion || '—'} />
                    {updateState && (
                      <div className="set-field">
                        <div className="set-field-text">
                          <label className="set-field-label">{t('setUpdateAvailableLabel')}</label>
                        </div>
                        <button
                          type="button"
                          className="set-update-btn"
                          onClick={() => void window.aiOffice.openUpdateDialog?.()}
                        >
                          {updateState.phase === 'downloading'
                            ? t('setUpdateDownloading', {
                                percent: Math.round(updateState.percent),
                              })
                            : updateState.phase === 'downloaded'
                              ? t('setUpdateRestart')
                              : t('setUpdateTo', { version: updateState.version })}
                        </button>
                      </div>
                    )}
                    <div className="set-field">
                      <div className="set-field-text">
                        <label className="set-field-label">{t('updateChannel')}</label>
                      </div>
                      <Dropdown
                        className="set-dd"
                        value={channel}
                        ariaLabel={t('updateChannel')}
                        options={CHANNEL_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label: t(opt.labelKey),
                        }))}
                        onPick={(v) => {
                          const next = v === 'beta' ? 'beta' : 'stable'
                          void savePreference(async () => {
                            await window.aiOffice.setUpdateChannel(next)
                            setChannel(next)
                          })
                        }}
                      />
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
          {!closePrompt && preferenceError && (
            <div className="set-preference-error" role="alert">
              <span>{copy[preferenceError]}</span>
              <button type="button" className="set-btn" onClick={() => setPreferenceError(null)}>
                {s('Close')}
              </button>
            </div>
          )}
          {!closePrompt && (closeAfterSave || Object.keys(activities).length > 0) && (
            <div className="set-activity-summary" role="status" aria-live="polite">
              {busy ? copy.working : dirty ? copy.pending : copy.attention}
            </div>
          )}
          {closePrompt && (
            <div
              className="set-close-prompt"
              role="alertdialog"
              aria-modal="true"
              aria-label={s('Discard unsaved settings?')}
            >
              <span>{s('Discard unsaved settings?')}</span>
              <button
                ref={keepEditing}
                type="button"
                className="set-btn"
                onClick={() => {
                  setClosePrompt(false)
                  onCloseCancelled?.()
                }}
              >
                {s('Keep editing')}
              </button>
              <button type="button" className="set-btn danger" disabled={busy} onClick={onClose}>
                {s('Discard and close')}
              </button>
            </div>
          )}
        </div>
      </div>
    </PanelActivityContext.Provider>
  )
}
