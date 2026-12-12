import { useState } from 'react'
import { useI18n, type TFunc } from '../locale'
import { usePanelActivity } from '../explorer/panel-state'
import { settingsCopy } from '../settings-copy'

export function GeneralAgentMcpSettings({ t }: { t: TFunc }) {
  const { lang } = useI18n()
  const [busy, setBusy] = useState(false)
  const [servers, setServers] = useState<string[] | null>(null)
  const [error, setError] = useState('')
  usePanelActivity(
    'provider',
    'agent-mcp-settings',
    busy
      ? { kind: 'busy', text: settingsCopy[lang].working }
      : error
        ? { kind: 'error', text: error }
        : null,
  )
  const api = window.nawaGeneralAgent
  if (!api?.showMcpConfig) return null

  async function configure(show: boolean) {
    setBusy(true)
    setError('')
    setServers(null)
    try {
      if (show) await api.showMcpConfig()
      else setServers(await api.checkMcpConfig())
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : ''
      // Electron prefixes rejected IPC messages. Show only main's sanitized validation text.
      const prefix = 'General Agent MCP configuration: '
      const index = message.indexOf(prefix)
      setError(index < 0 ? t('intgAgentMcpError') : message.slice(index + prefix.length))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="set-intg-part">
      <h4 className="set-pane-subtitle set-intg-step">{t('intgAgentMcpTitle')}</h4>
      <div className="set-field-desc set-intg-lead">{t('intgAgentMcpDesc')}</div>
      <div className="set-intg-actions">
        <button className="set-btn" disabled={busy} onClick={() => void configure(true)}>
          {t('intgAgentMcpShow')}
        </button>
        <button className="set-btn" disabled={busy} onClick={() => void configure(false)}>
          {t('intgAgentMcpCheck')}
        </button>
      </div>
      {servers !== null && (
        <p className="set-field-desc" role="status">
          {servers.length
            ? t('intgAgentMcpEnabled', { names: servers.join(', ') })
            : t('intgAgentMcpEmpty')}
        </p>
      )}
      {error && (
        <p className="set-field-desc" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
