// Modified for Nawa: remove hosted-service integrations.
import { useEffect, useRef, useState } from 'react'
import { NAWA_LOGO } from './brand-logos'
import { Icon } from './explorer/Icons'
import { useI18n } from './locale'
import './onboarding.css'

interface OnboardingProps {
  /** Persists completion. Analytics remains enabled unless opted out in Settings. */
  onDone: () => Promise<boolean>
}

const SLIDES = [
  { title: 'onbTitle1', subtitle: 'onbSubtitle1', body: 'onbBody1', art: 'logo' },
  { title: 'onbTitle2', subtitle: 'onbSubtitle2', body: 'onbBody2', art: 'folder' },
  { title: 'onbTitle3', subtitle: 'onbBody3', body: 'onbNote3', art: 'check' },
] as const

export function Onboarding({ onDone }: OnboardingProps) {
  const { t, lang } = useI18n()
  const [index, setIndex] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [failed, setFailed] = useState(false)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const slide = SLIDES[index]
  const isLast = index === SLIDES.length - 1

  useEffect(() => {
    const dialog = dialogRef.current!
    dialog.showModal()
    headingRef.current?.focus()
    return () => dialog.close()
  }, [])

  const finish = async () => {
    if (submitting) return
    setSubmitting(true)
    setFailed(false)
    try {
      if (!(await onDone())) setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setSubmitting(false)
    }
  }
  useEffect(() => {
    // Back and Skip can disappear on the next step.
    if (!dialogRef.current?.contains(document.activeElement)) headingRef.current?.focus()
    const stage = headingRef.current?.closest('.onb-stage')
    if (stage) stage.scrollTop = 0
  }, [index])
  const goTo = (step: number) => {
    setFailed(false)
    setIndex(step)
  }
  const next = () => (isLast ? void finish() : goTo(index + 1))
  const forward = lang === 'ar' ? 'ArrowLeft' : 'ArrowRight'
  const back = lang === 'ar' ? 'ArrowRight' : 'ArrowLeft'

  return (
    <dialog
      ref={dialogRef}
      className="onb-overlay"
      aria-labelledby="onb-title"
      onCancel={(event) => {
        event.preventDefault()
        void finish()
      }}
      onKeyDown={(event) => {
        if (submitting || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return
        if (
          event.key === forward ||
          (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement))
        ) {
          event.preventDefault()
          next()
        } else if (event.key === back && index > 0) {
          event.preventDefault()
          goTo(index - 1)
        }
      }}
    >
      <div className="onb-card">
        <div className="onb-stage">
          <div className="onb-slide active">
            {slide.art === 'logo' ? (
              <img className="onb-art onb-art-logo" src={NAWA_LOGO} alt="" />
            ) : (
              <span className="onb-art" aria-hidden="true">
                <Icon name={slide.art} size={36} />
              </span>
            )}
            <h2
              id="onb-title"
              className="onb-title"
              tabIndex={-1}
              ref={headingRef}
              aria-live="polite"
            >
              {t(slide.title)}
            </h2>
            <p className="onb-subtitle">{t(slide.subtitle)}</p>
            <p className="onb-body">{t(slide.body)}</p>
            {index === 0 && (
              <button
                type="button"
                className="onb-feedback"
                onClick={() => void window.aiOffice.openFeedback()}
              >
                {t('onbShareFeedback')} <Icon name="open" size={14} />
              </button>
            )}
            {isLast && (
              <div className="onb-consent">
                <strong>{t('setAnalytics')}</strong>
                <span>{t('setAnalyticsDesc')}</span>
              </div>
            )}
          </div>
        </div>
        {failed && (
          <p className="onb-error" role="alert">
            {t('onbSaveError')}
          </p>
        )}
        <div className="onb-footer">
          <div className="onb-dots">
            {SLIDES.map((item, i) => (
              <button
                type="button"
                key={item.title}
                className="onb-dot"
                aria-label={t('onbStepAria', { n: i + 1, total: SLIDES.length })}
                aria-current={i === index ? 'step' : undefined}
                disabled={submitting}
                onClick={() => goTo(i)}
              />
            ))}
          </div>
          <div className="onb-nav">
            {!isLast && (
              <button
                type="button"
                className="onb-skip"
                disabled={submitting}
                onClick={() => void finish()}
              >
                {t('onbSkip')}
              </button>
            )}
            {index > 0 && (
              <button
                type="button"
                className="onb-back"
                disabled={submitting}
                onClick={() => goTo(index - 1)}
              >
                {t('onbBack')}
              </button>
            )}
            <button type="button" className="onb-next" disabled={submitting} onClick={next}>
              {isLast ? t('onbStart') : t('onbNext')}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  )
}
