// Modified for Nawa: workbook opening/password changes, separate from worksheet protection.
import { useState } from 'react'
import { useI18n } from './i18n/locale'
import { useModalDialog } from './modal-dialog'

export function WorkbookPasswordDialog({
  mode,
  fileName,
  wrongPassword = false,
  onSubmit,
  onClose,
}: {
  readonly mode: 'open' | 'manage'
  readonly fileName?: string | undefined
  readonly wrongPassword?: boolean
  readonly onSubmit: (password: string | null) => Promise<string | null>
  readonly onClose: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const close = () => {
    if (!busy) onClose()
  }
  const modal = useModalDialog(close)
  const title = t(mode === 'open' ? 'dlgWorkbookUnlock' : 'dlgWorkbookPassword')
  const submit = async () => {
    if (busy || (mode === 'open' && !password)) return
    if (mode === 'manage' && password !== confirm) {
      setError(t('dlgProtectSheetMismatch'))
      return
    }
    setBusy(true)
    try {
      const failed = await onSubmit(password || null)
      setPassword('')
      setConfirm('')
      if (failed) setError(failed)
      else onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="dialog-backdrop" onClick={close}>
      <div
        className="format-cells-dialog"
        role="dialog"
        {...modal}
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <header>{title}</header>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <section className="dialog-body">
            {fileName && <p>{fileName}</p>}
            <p className="dialog-note">
              {t(mode === 'open' ? 'dlgWorkbookUnlockNote' : 'dlgWorkbookPasswordNote')}
            </p>
            <div className="dialog-grid">
              <label>
                {t('dlgWorkbookPasswordLabel')}
                <input
                  autoFocus
                  type="password"
                  autoComplete={mode === 'open' ? 'current-password' : 'new-password'}
                  maxLength={255}
                  value={password}
                  disabled={busy}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </label>
              {mode === 'manage' && (
                <label>
                  {t('dlgProtectSheetConfirm')}
                  <input
                    type="password"
                    autoComplete="new-password"
                    maxLength={255}
                    value={confirm}
                    disabled={busy}
                    onChange={(event) => setConfirm(event.target.value)}
                  />
                </label>
              )}
            </div>
            {(error || wrongPassword) && (
              <p className="dialog-note dialog-error" role="alert">
                {error ?? t('dlgWorkbookWrongPassword')}
              </p>
            )}
          </section>
          <div className="dialog-actions">
            <button type="button" className="secondary" disabled={busy} onClick={close}>
              {t('dlgCancel')}
            </button>
            <button
              type="submit"
              className="primary-action"
              disabled={busy || (mode === 'open' && !password)}
            >
              {t('dlgOk')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
