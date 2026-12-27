import { engines } from '../../../shared/computer-use'
import { ComputerSetup, ComputerSkillOption } from './ComputerUseSettings'
import { computerLabels } from './computer-labels'
import { useState } from 'react'
import type { McpAction, McpInventoryItem, McpScope } from '../../../shared/general-agent-api'
import { useI18n } from '../locale'
import { mcpLabels } from './mcp-labels'

export function SessionOptions({
  scope,
  desktop,
  change,
  mark,
}: {
  scope?: McpScope
  desktop: boolean
  change?: (scope: McpScope) => void
  mark: (value: boolean) => void
}) {
  const { lang } = useI18n()
  const labels = mcpLabels[lang]
  return (
    <>
      {change && (
        <select
          className="set-input"
          aria-label="MCP session"
          value={scope}
          onChange={(event) => change(event.target.value as McpScope)}
        >
          {(['task', 'conversation', 'shared'] as const).map((item) => (
            <option key={item} value={item}>
              {labels[item]}
            </option>
          ))}
        </select>
      )}
      <label className="set-agent-mcp-checkbox">
        <input type="checkbox" checked={desktop} onChange={(event) => mark(event.target.checked)} />
        {labels.desktop}
      </label>
    </>
  )
}

export function McpInventoryRow({
  item,
  busy,
  act,
  controls,
}: {
  controls?: React.ReactNode
  item: McpInventoryItem
  busy: boolean
  act: (action: McpAction) => Promise<boolean>
}) {
  const { lang, t } = useI18n()
  const l = mcpLabels[lang]
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState(item.scope)
  const [desktop, mark] = useState(!!item.desktop)
  const [mode, setMode] = useState('keep')
  const [credentials, setCredentials] = useState('')
  const [target, setTarget] = useState('')
  const [args, setArgs] = useState('')
  const [transport, setTransport] = useState<'http' | 'sse'>(item.kind === 'sse' ? 'sse' : 'http')
  const { name, kind } = item
  const local = kind === 'stdio'
  function reset() {
    setEditing(false)
    setMode('keep')
    setCredentials('')
    setTarget('')
    setArgs('')
    setScope(item.scope)
    mark(!!item.desktop)
    setTransport(item.kind === 'sse' ? 'sse' : 'http')
  }
  const button = (title: string, action: McpAction) => (
    <button className="set-btn" disabled={busy} onClick={() => void act(action)}>
      {title}
    </button>
  )
  let replacement: Record<string, string> | undefined
  if (mode === 'replace')
    try {
      const data = JSON.parse(credentials)
      if (
        data &&
        typeof data === 'object' &&
        !Array.isArray(data) &&
        Object.keys(data).length &&
        Object.values(data).every((value) => typeof value === 'string')
      )
        replacement = data
    } catch {
      /* Incomplete input */
    }
  const tools = item.tools.filter((tool) =>
    (tool.name + ' ' + (tool.description ?? '')).toLowerCase().includes(query.toLowerCase()),
  )
  return (
    <article className="set-agent-mcp-card">
      {controls}
      <strong dir="ltr">
        {!controls && name + ' · '}
        {kind}{' '}
        {item.package &&
          ' · ' + item.package.source + ' / ' + item.package.name + ' ' + item.package.version}
      </strong>
      <div className="set-field-desc">
        {[
          !controls &&
            (item.disabled
              ? l.disabled
              : item.running
                ? t('intgAgentMcpRunning')
                : local
                  ? t('intgAgentMcpStopped')
                  : item.endpoint),
          local && l[item.scope ?? 'task'],
          item.computer
            ? computerLabels[lang][engines[item.computer.engine].mode]
            : item.desktop && l.desktop,
          item.computer && computerLabels[lang].budget + ' · ' + item.computer.limit,
          item.credentials === 'encrypted' && l.encrypted,
          item.checked && l.tested + ' ' + new Date(item.checked).toLocaleString(lang),
        ]
          .filter(Boolean)
          .join(' · ')}
      </div>
      {item.computer && (
        <ComputerSkillOption
          engine={item.computer.engine}
          enabled={item.computer.skill === true}
          disabled={busy}
          onChange={(enabled) => void act({ action: 'setComputerSkill', name, enabled })}
        />
      )}
      {item.owners.map((id) => (
        <div className="set-field-desc" key={id}>
          {l.owner} · {id}
        </div>
      ))}
      {item.diagnostic && (
        <div role="alert" className="set-field-desc">
          {item.diagnostic}
        </div>
      )}
      <div className="set-intg-actions">
        {!item.disabled && button(l.test, { action: 'test', name })}
        {!local && item.running && button(t('intgAgentMcpStop'), { action: 'stop', name })}
        {button(item.disabled ? l.enable : l.disable, {
          action: 'enable',
          name,
          enabled: item.disabled,
        })}
        {!item.disabled && (
          <button
            className="set-btn"
            disabled={busy}
            onClick={() => {
              reset()
              setEditing(!editing)
            }}
          >
            {l.edit}
          </button>
        )}
        {!local &&
          item.endpoint?.startsWith('https:') &&
          button(l.signIn, { action: 'signIn', name })}
        {item.credentials === 'plain' && button(l.protect, { action: 'protect', name })}
        {item.legacyPackage &&
          !item.disabled &&
          button(t('intgAgentMcpInstall') + ' · ' + item.legacyPackage, { action: 'repair', name })}
        {item.package && !item.disabled && (
          <>
            {(!item.computer || item.package.version !== engines[item.computer.engine].version) &&
              button(l.update, { action: 'update', name })}
            {button(l.repair, { action: 'repair', name })}
          </>
        )}
        {confirm ? (
          <>
            {button(l.confirm, { action: 'remove', name })}
            <button className="set-btn" onClick={() => setConfirm(false)}>
              {l.cancel}
            </button>
          </>
        ) : (
          <button className="set-btn" disabled={busy} onClick={() => setConfirm(true)}>
            {item.package ? l.uninstall : l.remove}
          </button>
        )}
      </div>
      {editing && item.computer && (
        <ComputerSetup
          engine={item.computer.engine}
          item={item}
          busy={busy}
          act={act}
          close={reset}
        />
      )}
      {editing && !item.computer && (
        <form
          className="set-agent-mcp-form"
          onSubmit={(event) => {
            event.preventDefault()
            void act({
              action: 'edit',
              name,
              desktop,
              ...(local
                ? {
                    scope,
                    ...(target && { command: target, args: args.split(/\r?\n/).filter(Boolean) }),
                  }
                : { transport, ...(target && { url: target }) }),
              ...(mode !== 'keep' && { credentials: mode === 'clear' ? null : replacement }),
            }).then((ok) => {
              if (ok) reset()
            })
          }}
        >
          <fieldset disabled={busy}>
            {!item.package && (
              <label>
                {l.target}
                <input
                  className="set-input"
                  value={target}
                  type={local ? 'text' : 'url'}
                  onChange={(e) => setTarget(e.target.value)}
                  placeholder={local ? t('intgAgentMcpCommand') : item.endpoint}
                />
              </label>
            )}
            {local && target && (
              <label>
                {l.args}
                <textarea
                  className="set-input"
                  value={args}
                  onChange={(e) => setArgs(e.target.value)}
                />
              </label>
            )}
            {!local && (
              <select
                className="set-input"
                aria-label={t('intgAgentMcpTransport')}
                value={transport}
                onChange={(e) => setTransport(e.target.value === 'http' ? 'http' : 'sse')}
              >
                <option value="http">Streamable HTTP</option>
                <option value="sse">SSE</option>
              </select>
            )}
            <SessionOptions
              desktop={desktop}
              mark={mark}
              scope={scope}
              change={local ? setScope : undefined}
            />
            <select
              className="set-input"
              aria-label={t('intgAgentMcpAuth')}
              value={mode}
              onChange={(e) => {
                setMode(e.target.value)
                setCredentials('')
              }}
            >
              <option value="keep">{l.keep}</option>
              <option value="clear">{l.clear}</option>
              <option value="replace">{l.replace}</option>
            </select>
            {mode === 'replace' && (
              <input
                className="set-input"
                type="password"
                autoComplete="off"
                aria-label={l.replace}
                value={credentials}
                placeholder={local ? '{"API_KEY":"…"}' : '{"Authorization":"Bearer …"}'}
                onChange={(e) => setCredentials(e.target.value)}
              />
            )}
            <div className="set-intg-actions">
              <button className="set-btn primary" disabled={mode === 'replace' && !replacement}>
                {l.save}
              </button>
              <button type="button" className="set-btn" onClick={reset}>
                {l.cancel}
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {item.checked && (
        <details>
          <summary>
            {l.tools} · {item.tools.length}
            {item.catalogComplete === false && ' · ' + l.partial}
          </summary>
          <input
            className="set-input"
            type="search"
            placeholder={l.search}
            aria-label={l.search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="set-agent-mcp-tools">
            {tools.map((tool) => (
              <p key={tool.name}>
                <b>{tool.name}</b> {tool.description}
              </p>
            ))}
          </div>
        </details>
      )}
    </article>
  )
}
