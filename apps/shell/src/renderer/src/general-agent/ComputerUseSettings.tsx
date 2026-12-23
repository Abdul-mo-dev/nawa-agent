import { useState } from 'react'
import { engines, type Engine, type ComputerPolicy } from '../../../shared/computer-use'
import type { McpAction, McpInventoryItem } from '../../../shared/general-agent-api'
import { useI18n } from '../locale'
import { computerLabels } from './computer-labels'
import { mcpLabels } from './mcp-labels'

type Props = { busy: boolean; act: (input: McpAction) => Promise<boolean> }
export function ComputerSkillOption({
  engine,
  enabled,
  disabled,
  onChange,
}: {
  engine: Engine
  enabled: boolean
  disabled: boolean
  onChange: (enabled: boolean) => void
}) {
  const l = computerLabels[useI18n().lang]
  return (
    <label className="set-agent-mcp-checkbox" title={l.skillHelp}>
      <input
        type="checkbox"
        checked={enabled}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        {l.skill} · {l.skillNames[engine]} <bdi>({engines[engine].name})</bdi>
      </span>
    </label>
  )
}

export function ComputerSetup({
  busy,
  act,
  engine,
  item,
  close,
  cancel,
  automatic = false,
  withBrowser = false,
}: Props & {
  automatic?: boolean
  withBrowser?: boolean
  engine: Engine
  item?: McpInventoryItem
  close: () => void
  cancel?: () => void
}) {
  const { lang, t } = useI18n()
  const l = computerLabels[lang]
  const selected = engines[engine]
  const [policy, setPolicy] = useState<ComputerPolicy>(
    item?.computer ?? { engine, apps: [], limit: 50, background: engine === 'cua', skill: true },
  )
  const [browserSkill, setBrowserSkill] = useState(true)
  const [installing, setInstalling] = useState<Engine>()
  const [command, setCommand] = useState('')
  const [autoLaunch, setAuto] = useState(true)
  const [error, setError] = useState('')
  async function submit() {
    if (busy || installing) return
    if (item) {
      if (await act({ action: 'configureComputer', name: item.name, computer: policy })) close()
      return
    }
    const policies: ComputerPolicy[] = [policy]
    if (withBrowser)
      policies.push({
        engine: 'playwright',
        limit: policy.limit,
        background: false,
        apps: [],
        skill: browserSkill,
      })
    try {
      for (const computer of policies) {
        setInstalling(computer.engine)
        const ok = await act({
          action: 'setupComputer',
          name: engines[computer.engine].server,
          computer,
          autoLaunch,
          ...(command && { command }),
        })
        if (!ok) return
      }
      close()
    } finally {
      setInstalling(undefined)
    }
  }
  async function choose() {
    try {
      setError('')
      const path = await window.nawaGeneralAgent.pickComputerApp()
      if (!path) return
      if (engine === 'hcu') setCommand(path)
      else setPolicy((p) => ({ ...p, apps: [...new Set([...p.apps, path])] }))
    } catch {
      setError(l.failed)
    }
  }
  return (
    <form
      className="set-agent-mcp-form"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <fieldset disabled={busy}>
        <bdi className="set-field-label">
          {selected.name}{' '}
          {item?.package?.version ??
            (engine === 'hcu' && (command || !automatic) ? '' : selected.version)}
          {withBrowser && ' + Playwright ' + engines.playwright.version}
        </bdi>
        <div className="set-field-desc">{l[engine]}</div>
        {withBrowser && <div className="set-field-desc">{l.playwright}</div>}
        {automatic && !item && <div className="set-field-desc">{l.automatic}</div>}
        {!item && (
          <div className="set-field-stack">
            <ComputerSkillOption
              engine={engine}
              enabled={!!policy.skill}
              disabled={busy}
              onChange={(skill) => setPolicy((p) => ({ ...p, skill }))}
            />
            {withBrowser && (
              <ComputerSkillOption
                engine="playwright"
                enabled={browserSkill}
                disabled={busy}
                onChange={setBrowserSkill}
              />
            )}
            <div className="set-field-desc">{l.skillHelp}</div>
          </div>
        )}
        {engine === 'cua' && (
          <>
            <label className="set-agent-mcp-checkbox">
              <input
                type="checkbox"
                checked={policy.background}
                onChange={(e) => setPolicy({ ...policy, background: e.target.checked })}
              />
              {l.background}
            </label>
            <div className="set-field-stack">
              <span className="set-field-label">{l.apps}</span>
              <span className="set-field-desc">{l.selected}</span>
              {policy.apps.map((path) => (
                <div className="set-intg-actions" key={path}>
                  <bdi dir="ltr">{path}</bdi>
                  <button
                    type="button"
                    className="set-btn"
                    onClick={() =>
                      setPolicy({ ...policy, apps: policy.apps.filter((app) => app !== path) })
                    }
                  >
                    {mcpLabels[lang].remove}
                  </button>
                </div>
              ))}
              <div>
                <button
                  type="button"
                  className="set-btn"
                  disabled={policy.apps.length >= 32}
                  onClick={() => void choose()}
                >
                  {l.add}
                </button>
              </div>
            </div>
          </>
        )}
        {engine === 'hcu' && !item && (
          <div className="set-intg-actions">
            <button type="button" className="set-btn" onClick={() => void choose()}>
              {l.binary}
            </button>
            {command && <bdi>{command}</bdi>}
            {automatic && command && (
              <button type="button" className="set-btn" onClick={() => setCommand('')}>
                {l.useManaged}
              </button>
            )}
          </div>
        )}
        <label className="set-field-stack">
          <span className="set-field-label">{l.budget}</span>
          <input
            type="number"
            min={1}
            max={500}
            step={1}
            required
            className="set-input"
            value={policy.limit || ''}
            onChange={(e) => setPolicy({ ...policy, limit: Number(e.target.value) })}
          />
        </label>
        {!item && (
          <label className="set-agent-mcp-checkbox">
            <input
              type="checkbox"
              checked={autoLaunch}
              onChange={(e) => setAuto(e.target.checked)}
            />
            {t('intgAgentMcpAutoLaunch')}
          </label>
        )}
        <div className="set-field-desc">{item ? l.applies : l.risk}</div>
        {error && <p role="alert">{error}</p>}
      </fieldset>
      <div className="set-intg-actions">
        <button
          className="set-btn primary"
          disabled={
            busy ||
            (engine === 'cua' && !policy.apps.length) ||
            (engine === 'hcu' && !item && !automatic && !command)
          }
        >
          {installing
            ? l.working + ' ' + engines[installing].name
            : item
              ? l.save
              : command || (engine === 'hcu' && !automatic)
                ? l.connect
                : l.install}
        </button>
        <button
          className="set-btn"
          type="button"
          disabled={busy && !cancel}
          onClick={busy ? cancel : close}
        >
          {l.cancel}
        </button>
      </div>
    </form>
  )
}

export function ComputerUseSettings({
  inventory,
  platform,
  arch,
  busy,
  act,
  cancel,
}: Props & { inventory: McpInventoryItem[]; platform: string; arch: string; cancel: () => void }) {
  const l = computerLabels[useI18n().lang]
  const [selected, setSelected] = useState<Engine | 'recommended'>()
  const automatic = platform === 'win32' && (arch === 'x64' || arch === 'arm64')
  const installed = (engine: Engine) =>
    inventory.some((item) => item.name === engines[engine].server)
  const missing = (['cua', 'playwright'] as const).filter((engine) => !installed(engine))
  const setup = selected === 'recommended' ? missing[0] : selected
  const choices = (Object.keys(engines) as Engine[]).filter(
    (engine) =>
      engine === 'playwright' ||
      engine === 'hcu' ||
      (platform === 'win32' && (engine !== 'cua' || arch === 'x64' || arch === 'arm64')),
  )
  return (
    <section className="set-computer">
      <h5 className="set-intg-sub">{l.title}</h5>
      <div className="set-field-desc">{l.intro}</div>
      {setup ? (
        <ComputerSetup
          key={setup}
          engine={setup}
          automatic={automatic}
          withBrowser={selected === 'recommended' && missing.length === 2}
          busy={busy}
          act={act}
          close={() => setSelected(undefined)}
          cancel={cancel}
        />
      ) : (
        <div className="set-computer-list">
          {automatic && missing.length > 0 && (
            <div className="set-computer-engine">
              <div className="set-field-stack">
                <strong className="set-field-label" dir="ltr">
                  {missing.map((engine) => engines[engine].name).join(' + ')}
                </strong>
                <span className="set-field-desc">{l.recommendedHelp}</span>
              </div>
              <button
                className="set-btn primary"
                disabled={busy}
                onClick={() => setSelected('recommended')}
              >
                {l.recommended}
              </button>
            </div>
          )}
          {choices.map((engine) => {
            const entry = engines[engine]
            const configured = installed(engine)
            return (
              <div className="set-computer-engine" key={engine}>
                <div className="set-field-stack">
                  <strong className="set-field-label" dir="ltr">
                    {entry.name}
                  </strong>
                  <span className="set-field-desc">{l[engine]}</span>
                </div>
                <button
                  className="set-btn"
                  aria-label={(configured ? l.installed : l.setup) + ' ' + entry.name}
                  disabled={busy || configured}
                  onClick={() => setSelected(engine)}
                >
                  {configured ? l.installed : l.setup}
                </button>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
