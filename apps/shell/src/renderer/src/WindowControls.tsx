import { useEffect, useState } from 'react'
import { useI18n } from './locale'

const IS_MAC = navigator.platform.toLowerCase().includes('mac')

/**
 * Renderer-drawn minimize / maximize / close controls for Windows and Linux.
 * They sit at the logical inline end of the titlebar, so they mirror to the
 * opposite side from the sidebar when the UI switches to Arabic (RTL).
 */
export function WindowControls() {
  const { t } = useI18n()
  const api = window.nawaWindowControls
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    if (!api) return
    let alive = true
    void api
      .getState()
      .then((state) => {
        if (alive) setMaximized(state.maximized)
      })
      .catch(() => {})
    const off = api.onStateChanged((state) => setMaximized(state.maximized))
    return () => {
      alive = false
      off()
    }
  }, [api])

  if (!api || IS_MAC) return null

  const maximizeLabel = maximized ? t('windowRestore') : t('windowMaximize')
  return (
    <div className="window-controls" data-testid="window-controls">
      <button
        type="button"
        className="window-control-btn"
        data-testid="window-minimize"
        aria-label={t('windowMinimize')}
        title={t('windowMinimize')}
        onClick={() => void api.minimize().catch(console.error)}
      >
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M1 6h10" stroke="currentColor" strokeWidth="1" />
        </svg>
      </button>
      <button
        type="button"
        className="window-control-btn"
        data-testid="window-maximize"
        aria-label={maximizeLabel}
        title={maximizeLabel}
        onClick={() => void api.toggleMaximize().catch(console.error)}
      >
        {maximized ? (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path d="M3.5 3.5V1.5h7v7h-2" stroke="currentColor" strokeWidth="1" />
            <rect x="1.5" y="3.5" width="7" height="7" stroke="currentColor" strokeWidth="1" />
          </svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <rect x="1.5" y="1.5" width="9" height="9" stroke="currentColor" strokeWidth="1" />
          </svg>
        )}
      </button>
      <button
        type="button"
        className="window-control-btn window-close-btn"
        data-testid="window-close"
        aria-label={t('windowClose')}
        title={t('windowClose')}
        onClick={() => void api.close().catch(console.error)}
      >
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M1.5 1.5l9 9M10.5 1.5l-9 9" stroke="currentColor" strokeWidth="1" />
        </svg>
      </button>
    </div>
  )
}
