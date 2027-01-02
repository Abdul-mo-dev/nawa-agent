import { useEffect, useLayoutEffect, useState } from 'react'
import {
  changeWindowZoom,
  validWindowZoom,
  type WindowZoomPercent,
} from '../../../shared/window-zoom'
import { useI18n } from '../locale'
import { explorerText } from './strings'

const key = 'nawa.windowZoomPercent'
const mac = navigator.platform.toLowerCase().includes('mac')

function savedZoom(): WindowZoomPercent {
  try {
    const value = Number(localStorage.getItem(key))
    if (validWindowZoom(value)) return value
  } catch {
    // The controls also work when storage is unavailable.
  }
  return 100
}

export function WindowZoom() {
  const { lang } = useI18n()
  const t = explorerText(lang)
  const [percent, setPercent] = useState(savedZoom)
  useLayoutEffect(() => {
    window.nawaExplorer?.setWindowZoom?.(percent)
    try {
      localStorage.setItem(key, String(percent))
    } catch {
      // Keep this session's zoom.
    }
  }, [percent])

  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        !(mac ? event.metaKey : event.ctrlKey)
      )
        return
      let direction: -1 | 0 | 1
      switch (event.key) {
        case '+':
        case '=':
          direction = 1
          break
        case '-':
        case '_':
          direction = -1
          break
        case '0':
          direction = 0
          break
        default:
          return
      }
      event.preventDefault()
      setPercent((current) => changeWindowZoom(current, direction))
    }
    let lastStep = -Infinity
    const wheel = (event: WheelEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || (mac && event.metaKey)) || !event.deltaY)
        return
      event.preventDefault()
      // Trackpads deliver many small wheel events for one gesture.
      if (event.deltaMode === 0 && Math.abs(event.deltaY) < 50 && event.timeStamp - lastStep < 90)
        return
      lastStep = event.timeStamp
      setPercent((current) => changeWindowZoom(current, event.deltaY < 0 ? 1 : -1))
    }
    window.addEventListener('keydown', keyboard)
    window.addEventListener('wheel', wheel, { passive: false })
    return () => {
      window.removeEventListener('keydown', keyboard)
      window.removeEventListener('wheel', wheel)
    }
  }, [])

  return (
    <div role="group" aria-label={t('windowZoom')} className="ex-window-zoom">
      {([-1, 0, 1] as const).map((direction) => {
        const label = t(
          direction === 0 ? 'resetWindowZoom' : direction === 1 ? 'windowZoomIn' : 'windowZoomOut',
        )
        const shortcut = direction === 0 ? '0' : direction === 1 ? '+' : '−'
        return (
          <button
            type="button"
            key={direction}
            aria-label={direction === 0 ? `${percent}% · ${label}` : label}
            title={`${label} (${mac ? '⌘' : 'Ctrl+'}${shortcut})`}
            disabled={direction !== 0 && changeWindowZoom(percent, direction) === percent}
            onClick={() => setPercent((current) => changeWindowZoom(current, direction))}
          >
            {direction === 0 ? <bdi dir="ltr">{percent}%</bdi> : shortcut}
          </button>
        )
      })}
    </div>
  )
}
