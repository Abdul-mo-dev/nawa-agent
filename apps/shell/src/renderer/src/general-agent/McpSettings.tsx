import { ComputerUseSettings } from './ComputerUseSettings'
import { McpInventoryRow, SessionOptions } from './McpInventory'
import { mcpLabels } from './mcp-labels'
import type { McpAction, McpInventoryItem } from '../../../shared/general-agent-api'
import { useEffect, useState } from 'react'
import type { LocalMcpRegistration, LocalMcpStatus } from '../../../shared/general-agent-api'
import { useI18n, type TFunc } from '../locale'
import { usePanelActivity } from '../explorer/panel-state'
import { settingsCopy } from '../settings-copy'
import { LocalMcpInstallForm } from './LocalMcpInstallForm'

export function GeneralAgentMcpSettings({ t }: { t: TFunc }) {
  const { lang } = useI18n()
  const [inventory, setInventory] = useState<McpInventoryItem[]>([])
  const [platform, setPlatform] = useState({ platform: '', arch: '' })
  const [warnings, setWarnings] = useState<string[]>([])
  const [desktop, mark] = useState(false)
  const [busy, setBusy] = useState(false)
  const [servers, setServers] = useState<string[] | null>(null)
  const [error, setError] = useState('')
  const [adding, setAdding] = useState<'remote' | 'local' | null>(null)
  const [localServers, setLocalServers] = useState<LocalMcpStatus[]>([])
  const [launchingName, setLaunchingName] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [transport, setTransport] = useState<'http' | 'sse'>('http')
  const [auth, setAuth] = useState<'none' | 'bearer' | 'header' | 'oauth'>('none')
  const [headerName, setHeaderName] = useState('')
  const [credential, setCredential] = useState('')
  const [saved, setSaved] = useState(false)
  const suggestedName =
    URL.parse(url)
      ?.hostname.replace(/[^\w.-]/g, '-')
      .slice(0, 80) || 'mcp-server'
  usePanelActivity(
    'provider',
    'agent-mcp-settings',
    busy
      ? { kind: 'busy', text: settingsCopy[lang].working }
      : error
        ? { kind: 'error', text: error }
        : adding
          ? {
              kind: 'unsaved',
              text: t(adding === 'local' ? 'intgAgentMcpInstall' : 'intgAgentMcpAdd'),
            }
          : null,
  )
  const api = window.nawaGeneralAgent
  useEffect(() => {
    let active = true
    const refresh = () => {
      if (!busy && api?.mcpInventory) {
        void api
          .mcpInventory()
          .then((data) => {
            if (!active) return
            setInventory(data.servers)
            setPlatform({ platform: data.platform ?? '', arch: data.arch ?? '' })
            setWarnings(data.warnings)
            setLocalServers(data.servers.filter((item) => item.kind === 'stdio' && !item.disabled))
          })
          .catch(() => {
            if (active) setError(t('intgAgentMcpError'))
          })
      } else if (!busy && api?.localMcpServers)
        void api
          .localMcpServers()
          .then((next) => {
            if (active) setLocalServers(next)
          })
          .catch(() => {})
    }
    refresh()
    const interval = setInterval(refresh, 5000)
    return () => {
      active = false
      clearInterval(interval)
    }
  }, [api, busy, t])
  if (!api?.showMcpConfig) return null

  function resetForm() {
    mark(false)
    setAdding(null)
    setName('')
    setUrl('')
    setTransport('http')
    setAuth('none')
    setHeaderName('')
    setCredential('')
  }

  async function perform(operation: () => Promise<void>) {
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      await operation()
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

  async function manage(input: McpAction) {
    let ok = false
    const operation = async () => {
      await api.manageMcp(input)
      setServers(null)
      ok = true
    }
    if ('name' in input && input.action !== 'setComputerSkill')
      await runLaunch(input.name, operation)
    else await perform(operation)
    return ok
  }

  function configure(action: 'show' | 'check' | 'register') {
    return perform(async () => {
      if (action === 'show') await api.showMcpConfig()
      else if (action === 'check') {
        setServers(await api.checkMcpConfig())
        const next = await api.localMcpServers?.()
        if (next) setLocalServers(next)
      } else {
        const headers =
          auth === 'bearer'
            ? { Authorization: `Bearer ${credential.trim()}` }
            : auth === 'header'
              ? { [headerName.trim()]: credential }
              : undefined
        setServers(
          await api.registerMcpServer({
            name: name.trim() || suggestedName,
            url: url.trim(),
            transport,
            headers,
            ...(auth === 'oauth' && { oauth: true }),
            ...(desktop && { desktop }),
          }),
        )
        resetForm()
        setSaved(true)
      }
    })
  }

  async function runLaunch(name: string, operation: () => Promise<void>) {
    setLaunchingName(name)
    try {
      await perform(operation)
    } finally {
      setLaunchingName(null)
    }
  }

  function install(input: LocalMcpRegistration) {
    return runLaunch(input.name, async () => {
      setServers(await api.registerMcpServer(input))
      resetForm()
      setSaved(true)
      setLocalServers(await api.localMcpServers())
    })
  }

  async function cancelLaunch() {
    if (!launchingName) return
    try {
      setLocalServers(await api.stopMcpServer(launchingName))
    } catch {
      setError(t('intgAgentMcpError'))
    }
  }

  function localControls(server: LocalMcpStatus) {
    return (
      <div className="set-agent-mcp-local" key={server.name}>
        <div className="set-field-stack">
          <span className="set-field-label" dir="ltr">
            {server.name}
          </span>
          <span className="set-field-desc">
            {t(server.running ? 'intgAgentMcpRunning' : 'intgAgentMcpStopped')}
          </span>
        </div>
        <div className="set-intg-actions">
          <label className="set-agent-mcp-checkbox">
            <input
              type="checkbox"
              checked={server.autoLaunch}
              disabled={busy}
              onChange={(event) =>
                void perform(async () =>
                  setLocalServers(await api.setMcpAutoLaunch(server.name, event.target.checked)),
                )
              }
            />
            {t('intgAgentMcpAutoLaunch')}
          </label>
          <button
            className="set-btn"
            disabled={busy && launchingName !== server.name}
            onClick={() => {
              if (launchingName === server.name) void cancelLaunch()
              else if (server.running)
                void perform(async () => setLocalServers(await api.stopMcpServer(server.name)))
              else
                void runLaunch(server.name, async () =>
                  setLocalServers(await api.launchMcpServer(server.name)),
                )
            }}
          >
            {t(
              launchingName === server.name
                ? 'intgAgentMcpCancel'
                : server.running
                  ? 'intgAgentMcpStop'
                  : 'intgAgentMcpLaunch',
            )}
          </button>
        </div>
      </div>
    )
  }
  return (
    <section className="set-intg-part set-agent-mcp-section">
      <h4 className="set-pane-subtitle set-intg-step">{t('intgAgentMcpTitle')}</h4>
      <div className="set-field-desc set-intg-lead">{t('intgAgentMcpDesc')}</div>
      <div className="set-intg-actions">
        {!adding && (
          <button
            className="set-btn primary"
            disabled={busy}
            onClick={() => {
              setAdding('remote')
              setSaved(false)
              setError('')
            }}
          >
            {t('intgAgentMcpAdd')}
          </button>
        )}
        {!adding && (
          <button
            className="set-btn"
            disabled={busy}
            onClick={() => {
              setAdding('local')
              setSaved(false)
              setError('')
            }}
          >
            {t('intgAgentMcpInstall')}
          </button>
        )}
        <button className="set-btn" disabled={busy} onClick={() => void configure('show')}>
          {t('intgAgentMcpShow')}
        </button>
        <button className="set-btn" disabled={busy} onClick={() => void configure('check')}>
          {t('intgAgentMcpCheck')}
        </button>
      </div>
      {!adding && platform.platform && (
        <ComputerUseSettings
          {...platform}
          inventory={inventory}
          busy={busy}
          act={manage}
          cancel={() => void cancelLaunch()}
        />
      )}
      {adding === 'remote' && (
        <form
          className="set-agent-mcp-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (!busy) {
              if (auth === 'oauth') setLaunchingName(name.trim() || suggestedName)
              void configure('register').finally(() => setLaunchingName(null))
            }
          }}
        >
          <fieldset disabled={busy}>
            <label className="set-field-stack">
              <span className="set-field-label">{t('intgAgentMcpName')}</span>
              <input
                className="set-input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={suggestedName}
                pattern="[a-zA-Z0-9_.\x2D]{1,80}"
                maxLength={80}
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label className="set-field-stack">
              <span className="set-field-label">{t('intgAgentMcpUrl')}</span>
              <input
                className="set-input"
                type="url"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://example.com/mcp"
                required
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label className="set-field-stack">
              <span className="set-field-label">{t('intgAgentMcpTransport')}</span>
              <select
                className="set-input"
                value={transport}
                onChange={(event) => setTransport(event.target.value === 'sse' ? 'sse' : 'http')}
              >
                <option value="http">Streamable HTTP</option>
                <option value="sse">SSE</option>
              </select>
            </label>
            <label className="set-field-stack">
              <span className="set-field-label">{t('intgAgentMcpAuth')}</span>
              <select
                className="set-input"
                value={auth}
                onChange={(event) => {
                  setAuth(event.target.value as typeof auth)
                  setCredential('')
                  setHeaderName('')
                }}
              >
                <option value="none">{t('intgAgentMcpNoAuth')}</option>
                <option value="oauth">{mcpLabels[lang].signIn}</option>
                <option value="bearer">{t('intgAgentMcpBearer')}</option>
                <option value="header">{t('intgAgentMcpCustomHeader')}</option>
              </select>
            </label>
            {auth === 'header' && (
              <label className="set-field-stack">
                <span className="set-field-label">{t('intgAgentMcpHeaderName')}</span>
                <input
                  className="set-input"
                  value={headerName}
                  onChange={(event) => setHeaderName(event.target.value)}
                  placeholder="X-API-Key"
                  required
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            )}
            <SessionOptions desktop={desktop} mark={mark} />
            {auth !== 'none' && auth !== 'oauth' && (
              <label className="set-field-stack">
                <span className="set-field-label">
                  {t(auth === 'bearer' ? 'intgAgentMcpToken' : 'intgAgentMcpHeaderValue')}
                </span>
                <input
                  className="set-input"
                  type="password"
                  value={credential}
                  onChange={(event) => setCredential(event.target.value)}
                  required
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="set-field-desc">{t('intgAgentMcpSecretHint')}</span>
              </label>
            )}
          </fieldset>
          <div className="set-intg-actions">
            <button
              className="set-btn primary"
              type="submit"
              disabled={
                busy ||
                !url.trim() ||
                (auth !== 'none' && auth !== 'oauth' && !credential.trim()) ||
                (auth === 'header' && !headerName.trim())
              }
            >
              {t('intgAgentMcpSave')}
            </button>
            <button
              className="set-btn"
              type="button"
              disabled={busy && !launchingName}
              onClick={() => {
                if (launchingName) {
                  void cancelLaunch()
                  return
                }
                resetForm()
                setError('')
              }}
            >
              {t('intgAgentMcpCancel')}
            </button>
          </div>
        </form>
      )}
      {adding === 'local' && (
        <LocalMcpInstallForm
          t={t}
          busy={busy}
          onSubmit={(input) => void install(input)}
          onCancel={() => {
            if (launchingName) void cancelLaunch()
            else {
              resetForm()
              setError('')
            }
          }}
        />
      )}
      {!api.mcpInventory && localServers.length > 0 && (
        <div className="set-agent-mcp-list">
          <h5 className="set-intg-sub">{t('intgAgentMcpLocalServers')}</h5>
          {localServers.map((server) => localControls(server))}
        </div>
      )}
      {warnings.map((warning, index) => (
        <p className="set-field-desc" role="alert" key={index}>
          {warning}
        </p>
      ))}
      {inventory.length > 0 && (
        <div className="set-agent-mcp-list">
          <div className="set-intg-actions">
            <button className="set-btn" onClick={() => void manage({ action: 'stopAll' })}>
              {mcpLabels[lang].stop}
            </button>
            {busy && launchingName && !adding && (
              <button className="set-btn" onClick={() => void cancelLaunch()}>
                {t('intgAgentMcpCancel')}
              </button>
            )}
          </div>
          {inventory.map((item) => (
            <McpInventoryRow
              key={item.name}
              item={item}
              busy={busy}
              act={manage}
              controls={item.kind === 'stdio' && !item.disabled ? localControls(item) : undefined}
            />
          ))}
        </div>
      )}
      {saved && (
        <p className="set-field-desc" role="status">
          {t('intgAgentMcpSaved')}
        </p>
      )}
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
