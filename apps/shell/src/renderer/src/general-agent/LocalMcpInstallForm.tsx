import { SessionOptions } from './McpInventory'
import { mcpLabels } from './mcp-labels'
import { useI18n } from '../locale'
import { useState } from 'react'
import type { LocalMcpRegistration } from '../../../shared/general-agent-api'
import type { TFunc } from '../locale'

export function LocalMcpInstallForm({
  t,
  busy,
  onSubmit,
  onCancel,
}: {
  t: TFunc
  busy: boolean
  onSubmit: (input: LocalMcpRegistration) => void
  onCancel: () => void
}) {
  const [scope, setScope] = useState<LocalMcpRegistration['scope']>('task')
  const [desktop, mark] = useState(false)
  const { lang } = useI18n()
  const [source, setSource] = useState<LocalMcpRegistration['source']>('npm')
  const [packageName, setPackageName] = useState('')
  const [command, setCommand] = useState('')
  const [name, setName] = useState('')
  const [args, setArgs] = useState('')
  const [env, setEnv] = useState<Array<{ name: string; value: string }>>([])
  const [autoLaunch, setAutoLaunch] = useState(true)
  const suggestedName =
    (source === 'command'
      ? command.split(/[\\/]/).at(-1)
      : packageName.replace(/^@/, '').split('@')[0]
    )
      ?.replace(/[^\w.-]/g, '-')
      .slice(0, 80) || 'local-mcp'
  const valid =
    (source === 'command' ? command.trim() : packageName.trim()) &&
    env.every((row) => row.name.trim())
  return (
    <form
      className="set-agent-mcp-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (busy || !valid) return
        onSubmit({
          name: name.trim() || suggestedName,
          transport: 'stdio',
          source,
          package: source === 'command' ? undefined : packageName.trim(),
          command: command.trim() || undefined,
          args: args.split(/\r?\n/).filter((arg) => arg.length > 0),
          env: env.length
            ? Object.fromEntries(env.map((row) => [row.name.trim(), row.value]))
            : undefined,
          autoLaunch,
          ...(desktop && { desktop }),
          ...(scope !== 'task' && { scope }),
        })
      }}
    >
      <fieldset disabled={busy}>
        <label className="set-field-stack">
          <span className="set-field-label">{t('intgAgentMcpInstallSource')}</span>
          <select
            className="set-input"
            value={source}
            onChange={(event) => {
              setSource(event.target.value as typeof source)
              setCommand('')
              setPackageName('')
            }}
          >
            <option value="npm">Node.js (npm)</option>
            <option value="uvx">Python (uv)</option>
            <option value="command">{t('intgAgentMcpInstalledCommand')}</option>
          </select>
        </label>
        {source === 'npm' && (
          <div className="set-intg-actions">
            <span className="set-field-desc">{mcpLabels[lang].presets}</span>
            {[
              '@modelcontextprotocol/server-memory',
              '@modelcontextprotocol/server-filesystem',
              '@playwright/mcp',
            ].map((pkg) => (
              <button
                className="set-btn"
                type="button"
                key={pkg}
                onClick={() => {
                  setPackageName(pkg)
                  setCommand('')
                  setArgs('')
                  setEnv([])
                  setName('')
                }}
              >
                {pkg.split('/').pop() === 'mcp' ? 'Playwright' : pkg.split('server-').pop()}
              </button>
            ))}
          </div>
        )}
        {source !== 'command' && (
          <label className="set-field-stack">
            <span className="set-field-label">{t('intgAgentMcpPackage')}</span>
            <input
              className="set-input"
              value={packageName}
              onChange={(event) => setPackageName(event.target.value)}
              placeholder={source === 'npm' ? '@scope/mcp-server' : 'mcp-server'}
              required
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        )}
        <label className="set-field-stack">
          <span className="set-field-label">
            {t(source === 'command' ? 'intgAgentMcpCommand' : 'intgAgentMcpOptionalCommand')}
          </span>
          <input
            className="set-input"
            value={command}
            onChange={(event) => setCommand(event.target.value)}
            required={source === 'command'}
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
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
          <span className="set-field-label">{t('intgAgentMcpArgs')}</span>
          <textarea
            className="set-input"
            rows={3}
            value={args}
            onChange={(event) => setArgs(event.target.value)}
            dir="ltr"
            spellCheck={false}
          />
        </label>
        <SessionOptions scope={scope} change={setScope} desktop={desktop} mark={mark} />
        {env.map((row, index) => (
          <div className="set-agent-mcp-env" key={index}>
            <label className="set-field-stack">
              <span className="set-field-label">{t('intgAgentMcpEnvName')}</span>
              <input
                className="set-input"
                value={row.name}
                required
                onChange={(event) =>
                  setEnv(
                    env.map((item, i) =>
                      i === index ? { ...item, name: event.target.value } : item,
                    ),
                  )
                }
                placeholder="API_KEY"
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label className="set-field-stack">
              <span className="set-field-label">{t('intgAgentMcpEnvValue')}</span>
              <input
                type="password"
                className="set-input"
                value={row.value}
                onChange={(event) =>
                  setEnv(
                    env.map((item, i) =>
                      i === index ? { ...item, value: event.target.value } : item,
                    ),
                  )
                }
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <button
              type="button"
              className="set-btn"
              onClick={() => setEnv(env.filter((_, i) => i !== index))}
            >
              {t('intgAgentMcpRemoveEnv')}
            </button>
          </div>
        ))}
        <div className="set-intg-actions">
          <button
            type="button"
            className="set-btn"
            onClick={() => setEnv([...env, { name: '', value: '' }])}
          >
            {t('intgAgentMcpAddEnv')}
          </button>
        </div>
        {env.length > 0 && <span className="set-field-desc">{t('intgAgentMcpSecretHint')}</span>}
        <label className="set-agent-mcp-checkbox">
          <input
            type="checkbox"
            checked={autoLaunch}
            onChange={(event) => setAutoLaunch(event.target.checked)}
          />
          {t('intgAgentMcpAutoLaunch')}
        </label>
        <span className="set-field-desc">{t('intgAgentMcpInstallHint')}</span>
      </fieldset>
      <div className="set-intg-actions">
        <button type="submit" className="set-btn primary" disabled={busy || !valid}>
          {t(source === 'command' ? 'intgAgentMcpAddLaunch' : 'intgAgentMcpInstallLaunch')}
        </button>
        <button type="button" className="set-btn" onClick={onCancel}>
          {t('intgAgentMcpCancel')}
        </button>
        {busy && (
          <span className="set-field-desc" role="status">
            {t('intgAgentMcpLaunching')}
          </span>
        )}
      </div>
    </form>
  )
}
