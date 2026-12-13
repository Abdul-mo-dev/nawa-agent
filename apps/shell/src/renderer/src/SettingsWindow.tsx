import { useCallback, useEffect, useRef, useState } from 'react'
import {
  parseSettingsTarget,
  settingsTargetFromHash,
  type SettingsCloseRequest,
  type SettingsTarget,
  type SettingsWindowState,
} from '../../shared/settings-window-api'
import { SettingsModal } from './SettingsModal'
import { useI18n } from './locale'
import './settings-window.css'

const COPY = {
  en: {
    loading: 'Opening Settings…',
    load: 'Settings could not finish opening. Try again.',
    sync: 'Settings could not update the window state. Keep this window open and try again.',
    close: 'Settings could not close. Finish or cancel any running operation, then try again.',
    retry: 'Try again',
  },
  ja: {
    loading: '設定を開いています…',
    load: '設定を開けませんでした。もう一度お試しください。',
    sync: '設定ウィンドウの状態を更新できませんでした。このウィンドウを開いたまま、もう一度お試しください。',
    close:
      '設定を閉じられませんでした。実行中の操作を完了またはキャンセルしてから、もう一度お試しください。',
    retry: '再試行',
  },
  ar: {
    loading: 'جارٍ فتح الإعدادات…',
    load: 'تعذر إكمال فتح الإعدادات. حاول مجددًا.',
    sync: 'تعذر تحديث حالة نافذة الإعدادات. اترك النافذة مفتوحة وحاول مجددًا.',
    close: 'تعذر إغلاق الإعدادات. أكمل العملية الجارية أو ألغها، ثم حاول مجددًا.',
    retry: 'حاول مجددًا',
  },
} as const

/** A dedicated renderer: no document tab strip, workspace, or chat is mounted here. */
export function SettingsWindow() {
  const { lang, t } = useI18n()
  const copy = COPY[lang]
  const api = window.nawaSettingsWindow
  const [target, setTarget] = useState<SettingsTarget>(() => settingsTargetFromHash(location.hash))
  const [ready, setReady] = useState(!api)
  const [error, setError] = useState<'load' | 'sync' | 'close' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const closeRequestRef = useRef<(() => void) | null>(null)
  const pendingClose = useRef<SettingsCloseRequest | null>(null)
  const closing = useRef(false)
  const state = useRef<SettingsWindowState>({ busy: false, dirty: false, section: target.section })

  useEffect(() => {
    document.title = `Nawa — ${t('settings')}`
  }, [lang, t])

  const cancelClose = useCallback(() => {
    const pending = pendingClose.current
    pendingClose.current = null
    if (pending && api) void api.cancelClose(pending.id).catch(() => setError('sync'))
  }, [api])

  const close = useCallback(() => {
    if (closing.current) return
    closing.current = true
    if (!api) {
      window.close()
      return
    }
    void api.close(pendingClose.current?.id).catch(() => {
      closing.current = false
      cancelClose()
      setError('close')
    })
  }, [api, cancelClose])

  const publishState = useCallback(
    (next: SettingsWindowState) => {
      state.current = next
      if (api)
        void api.updateState(next).then(
          () => setError((current) => (current === 'sync' ? null : current)),
          () => setError('sync'),
        )
    },
    [api],
  )

  useEffect(() => {
    let alive = true
    let receivedTarget = false
    const acceptTarget = (value: unknown) => {
      const next = parseSettingsTarget(value)
      if (!alive || !next) return
      receivedTarget = true
      setTarget(next)
    }
    const offTarget = api?.onTarget(acceptTarget)
    const offClose = api?.onCloseRequested((request) => {
      pendingClose.current = request
      closeRequestRef.current?.()
    })
    const message = (event: MessageEvent) => {
      if (!window.opener || event.source !== window.opener || event.origin !== location.origin)
        return
      if (event.data?.type === 'nawa:settings-target') acceptTarget(event.data.target)
      if (event.data?.type === 'nawa:settings-ready-request')
        window.opener.postMessage({ type: 'nawa:settings-ready' }, location.origin)
    }
    if (!api) {
      window.addEventListener('message', message)
      window.opener?.postMessage({ type: 'nawa:settings-ready' }, location.origin)
    } else {
      void api
        .getState()
        .then(({ target: initial }) => {
          if (!alive) return
          // An entry point may send a newer target while getState is in flight.
          if (!receivedTarget) acceptTarget(initial)
          setReady(true)
          setError(null)
        })
        .catch(() => {
          if (alive) setError('load')
        })
    }
    return () => {
      alive = false
      offTarget?.()
      offClose?.()
      window.removeEventListener('message', message)
    }
  }, [api, attempt])

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (closing.current || (!state.current.busy && !state.current.dirty)) return
      event.preventDefault()
      event.returnValue = ''
      // Native close normally goes through the main-process guard. This also
      // protects reloads, the brief interval before its state message
      // arrives, and the browser fallback (no bridge): run the same
      // busy/dirty guard the in-page close used to drive.
      closeRequestRef.current?.()
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [api])

  const retry = () => {
    if (!ready) {
      setError(null)
      setAttempt((value) => value + 1)
    } else if (error === 'sync') publishState(state.current)
    else {
      setError(null)
      closeRequestRef.current?.()
    }
  }

  return (
    <main className="settings-window-page">
      {error && (
        <div className="settings-window-error" role="alert">
          <span>{copy[error]}</span>
          <button type="button" onClick={retry}>
            {copy.retry}
          </button>
        </div>
      )}
      {ready ? (
        <SettingsModal
          presentation="window"
          target={target}
          closeRequestRef={closeRequestRef}
          onStateChange={publishState}
          onCloseCancelled={cancelClose}
          onClose={close}
        />
      ) : !error ? (
        <p className="settings-window-loading" role="status">
          {copy.loading}
        </p>
      ) : null}
    </main>
  )
}
