import { useId, useRef, useState } from 'react'
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  type AppearancePreferences,
} from '../../../shared/appearance-preferences'
import { useI18n } from '../locale'
import { appearanceStrings } from '../i18n/strings-appearance'
import { PatternArtwork } from './PatternArtwork'
import { updateAppearancePreferences, useAppearancePreferences } from './appearance-store'
import { usePanelActivity } from '../explorer/panel-state'
import './appearance.css'
import './appearance-settings.css'

const PATTERNS = ['arabesque', 'floral', 'lattice', 'none'] as const
const INTENSITIES = ['subtle', 'balanced', 'strong'] as const
const COLORS = ['theme', 'neutral'] as const
const PLACEMENTS = ['chat', 'directory', 'sidebar'] as const

/** Shared appearance controls. The store owns live updates, persistence and rollback. */
export function AppearanceSettings() {
  const { lang } = useI18n()
  const labels = appearanceStrings[lang]
  const preferences = useAppearancePreferences()
  const id = useId()
  const requests = useRef({
    nextId: 0,
    pending: 0,
    latest: {} as Partial<Record<keyof AppearancePreferences, number>>,
    failed: {} as Partial<AppearancePreferences>,
  })
  const [feedback, setFeedback] = useState<{
    pending: number
    failed: Partial<AppearancePreferences> | null
    saved: boolean
  }>({ pending: 0, failed: null, saved: false })
  const saving = feedback.pending > 0
  usePanelActivity(
    'provider',
    'appearance-settings',
    saving
      ? { kind: 'busy', text: labels.saving }
      : feedback.failed
        ? { kind: 'error', text: labels.saveError }
        : null,
  )
  const enabled = preferences.pattern !== 'none'

  const save = (patch: Partial<AppearancePreferences>) => {
    const state = requests.current
    const id = ++state.nextId
    const fields = Object.keys(patch) as (keyof AppearancePreferences)[]
    for (const field of fields) {
      state.latest[field] = id
      delete state.failed[field]
    }
    state.pending += 1
    const publishFeedback = (saved: boolean) =>
      setFeedback({
        pending: state.pending,
        failed: Object.keys(state.failed).length ? { ...state.failed } : null,
        saved,
      })
    publishFeedback(false)
    // Keep controls focusable while the shared store serializes writes. Disabling
    // native radios here would interrupt their arrow-key navigation on each save.
    void updateAppearancePreferences(patch).then(
      () => {
        state.pending -= 1
        publishFeedback(true)
      },
      () => {
        state.pending -= 1
        // A newer choice supersedes only the same fields. Keep unrelated failures
        // visible, and never retry a value the user has already changed again.
        const failed = Object.fromEntries(
          fields
            .filter((field) => state.latest[field] === id)
            .map((field) => [field, patch[field]]),
        ) as Partial<AppearancePreferences>
        state.failed = { ...state.failed, ...failed }
        publishFeedback(false)
      },
    )
  }

  return (
    <section
      className="nawa-appearance-settings"
      aria-labelledby={`${id}-title`}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
    >
      <h4 id={`${id}-title`} className="nawa-settings-heading">
        {labels.title}
      </h4>
      <p className="nawa-appearance-description">{labels.description}</p>
      <fieldset className="nawa-appearance-controls" aria-busy={saving}>
        <legend className="ex-sr-only">{labels.title}</legend>
        <fieldset className="nawa-pattern-options">
          <legend>{labels.patternStyle}</legend>
          <div className="nawa-pattern-options-grid">
            {PATTERNS.map((pattern) => (
              <label className="nawa-pattern-option" key={pattern}>
                <input
                  type="radio"
                  name={`${id}-pattern`}
                  value={pattern}
                  checked={preferences.pattern === pattern}
                  onChange={() => save({ pattern })}
                />
                <span className="nawa-pattern-thumbnail" aria-hidden="true">
                  {pattern === 'none' ? (
                    <span className="nawa-pattern-none-mark" />
                  ) : (
                    <PatternArtwork pattern={pattern} />
                  )}
                </span>
                <span className="nawa-pattern-option-label">{labels[pattern]}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="nawa-appearance-details" disabled={!enabled}>
          <legend className="ex-sr-only">{labels.patternStyle}</legend>
          <div className="nawa-appearance-selects">
            <label className="nawa-appearance-select">
              <span>{labels.intensity}</span>
              <select
                value={preferences.intensity}
                onChange={(event) =>
                  save({ intensity: event.target.value as AppearancePreferences['intensity'] })
                }
              >
                {INTENSITIES.map((intensity) => (
                  <option key={intensity} value={intensity}>
                    {labels[intensity]}
                  </option>
                ))}
              </select>
            </label>
            <label className="nawa-appearance-select">
              <span>{labels.color}</span>
              <select
                value={preferences.color}
                onChange={(event) =>
                  save({ color: event.target.value as AppearancePreferences['color'] })
                }
              >
                {COLORS.map((color) => (
                  <option key={color} value={color}>
                    {labels[color]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="nawa-appearance-placements">
            <legend>{labels.placements}</legend>
            {PLACEMENTS.map((placement) => (
              <label key={placement}>
                <input
                  type="checkbox"
                  checked={preferences[placement]}
                  onChange={(event) => save({ [placement]: event.target.checked })}
                  aria-describedby={placement === 'sidebar' ? `${id}-sidebar-hint` : undefined}
                />
                <span>{labels[placement]}</span>
              </label>
            ))}
          </fieldset>
          <p className="nawa-appearance-hint" id={`${id}-sidebar-hint`}>
            {labels.sidebarHint}
          </p>
        </fieldset>
      </fieldset>

      <figure
        className="nawa-appearance-preview nawa-pattern-theme"
        data-intensity={preferences.intensity}
        data-color={preferences.color}
        aria-labelledby={`${id}-preview`}
      >
        <figcaption id={`${id}-preview`}>{labels.preview}</figcaption>
        <div className="nawa-appearance-preview-panels">
          {(['sidebar', 'directory', 'chat'] as const).map((placement) => (
            <div
              className={`nawa-appearance-preview-${placement}`}
              key={placement}
              data-placement={placement}
            >
              <span>
                {placement === 'sidebar'
                  ? labels.previewSidebar
                  : placement === 'directory'
                    ? labels.previewDirectory
                    : labels.previewChat}
              </span>
              {preferences.pattern !== 'none' && preferences[placement] && (
                <PatternArtwork
                  pattern={preferences.pattern}
                  className="nawa-appearance-preview-art"
                />
              )}
            </div>
          ))}
        </div>
        <p className="nawa-appearance-hint">{enabled ? labels.previewHint : labels.previewOff}</p>
      </figure>

      <div className="nawa-appearance-actions">
        <button
          className="set-btn"
          type="button"
          onClick={() => save({ ...DEFAULT_APPEARANCE_PREFERENCES })}
        >
          {labels.reset}
        </button>
        <span className="nawa-appearance-status" role="status" aria-live="polite">
          {saving ? labels.saving : feedback.saved && !feedback.failed ? labels.saved : ''}
        </span>
      </div>
      {feedback.failed && (
        <div className="nawa-appearance-error" role="alert">
          <span>{labels.saveError}</span>
          <button
            className="set-btn"
            type="button"
            aria-disabled={saving}
            onClick={() => {
              if (!saving && feedback.failed) save(feedback.failed)
            }}
          >
            {labels.retry}
          </button>
        </div>
      )}
    </section>
  )
}
