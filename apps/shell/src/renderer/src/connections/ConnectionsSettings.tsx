import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type {
  ConnectedAccount,
  ConnectionAccess,
  ConnectionConnectInput,
  ConnectionProvider,
  ConnectionProviderSetup,
  ConnectionService,
  ConnectionSetupInput,
  ConnectionsSnapshot,
} from '../../../shared/connections-api'
import { usePanelActivity } from '../explorer/panel-state'
import { useI18n } from '../locale'
import { connectionsCopy, connectionText, type ConnectionsCopy } from './connections-copy'
import './connections-settings.css'

const PROVIDERS: ConnectionProvider[] = ['google', 'microsoft']
const PROVIDER_NAMES = { google: 'Google', microsoft: 'Microsoft' }
const SERVICES: Record<ConnectionProvider, ConnectionService[]> = {
  google: ['gmail', 'google-drive'],
  microsoft: ['outlook', 'onedrive', 'teams'],
}
const TENANTS = ['common', 'organizations', 'consumers']
const TENANT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMPTY_SETUPS: Record<ConnectionProvider, ConnectionProviderSetup> = {
  google: {
    provider: 'google',
    clientId: '',
    tenant: '',
    hasClientSecret: false,
    configured: false,
  },
  microsoft: {
    provider: 'microsoft',
    clientId: '',
    tenant: 'common',
    hasClientSecret: false,
    configured: false,
  },
}

type Operation =
  | { kind: 'connect'; provider: ConnectionProvider; accountId?: string }
  | { kind: 'configure'; provider: ConnectionProvider }
  | { kind: 'disconnect'; accountId: string }

const nameOf = (account: ConnectedAccount) => account.email || account.displayName
const accessKey = (services: ConnectionAccess[]) =>
  JSON.stringify(services.map(({ service, access }) => [service, access]).sort())
const readOnlyServices = (setup: ConnectionProviderSetup): ConnectionAccess[] =>
  SERVICES[setup.provider]
    // Teams opts the OAuth flow into work/school accounts. Do not make the
    // combined-account default silently exclude personal Outlook/OneDrive users.
    .filter(
      (service) =>
        service !== 'teams' || setup.tenant === 'organizations' || TENANT_ID.test(setup.tenant),
    )
    .map((service) => ({ service, access: 'read' }))

function detailOf(cause: unknown): string {
  const text = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : ''
  // The main process returns credential-free messages; keep transport wrappers out of the UI.
  return text
    .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
    .trim()
    .slice(0, 400)
}

function ServiceChoices({
  setup,
  value,
  onChange,
  disabled,
  copy,
}: {
  setup: ConnectionProviderSetup
  value: ConnectionAccess[]
  onChange(next: ConnectionAccess[]): void
  disabled: boolean
  copy: ConnectionsCopy
}) {
  const id = useId()
  const personalOnly = setup.provider === 'microsoft' && setup.tenant === 'consumers'
  return (
    <fieldset className="connection-services" disabled={disabled}>
      <legend>{copy.permissions}</legend>
      {SERVICES[setup.provider].map((service) => (
        <label className="connection-service" key={service}>
          <span>{copy[service]}</span>
          <select
            className="set-input"
            aria-label={connectionText(copy.serviceAccess, { service: copy[service] })}
            aria-describedby={service === 'teams' ? `${id}-teams` : undefined}
            value={value.find((entry) => entry.service === service)?.access ?? 'off'}
            onChange={(event) => {
              const selected = event.target.value
              const next = value.filter((entry) => entry.service !== service)
              if (selected === 'read' || selected === 'read-write')
                next.push({ service, access: selected })
              onChange(next)
            }}
          >
            <option value="off">{copy.off}</option>
            <option value="read" disabled={service === 'teams' && personalOnly}>
              {copy.read}
            </option>
            <option value="read-write" disabled={service === 'teams' && personalOnly}>
              {copy.readWrite}
            </option>
          </select>
        </label>
      ))}
      {setup.provider === 'microsoft' && (
        <p className="connection-hint" id={`${id}-teams`}>
          {personalOnly ? copy.teamsPersonal : copy.teamsHelp}
        </p>
      )}
    </fieldset>
  )
}

function AddAccount({
  setup,
  busy,
  secure,
  copy,
  onConnect,
  onSetup,
}: {
  setup: ConnectionProviderSetup
  busy: boolean
  secure: boolean
  copy: ConnectionsCopy
  onConnect(input: ConnectionConnectInput): Promise<ConnectedAccount | undefined>
  onSetup(provider: ConnectionProvider): void
}) {
  const [services, setServices] = useState(() => readOnlyServices(setup))
  const tenant = useRef(setup.tenant)
  useEffect(() => {
    if (tenant.current === setup.tenant) return
    tenant.current = setup.tenant
    setServices(readOnlyServices(setup))
  }, [setup])
  const dirty = accessKey(services) !== accessKey(readOnlyServices(setup))
  usePanelActivity(
    'provider',
    `connections-new-${setup.provider}`,
    dirty ? { kind: 'unsaved', text: copy.unsavedSelection } : null,
  )
  const provider = PROVIDER_NAMES[setup.provider]
  return (
    <section className="connection-card" data-new-provider={setup.provider}>
      <div className="connection-card-heading">
        <h5>{provider}</h5>
        {!setup.configured && <span className="connection-state">{copy.setupNeeded}</span>}
      </div>
      <ServiceChoices
        setup={setup}
        value={services}
        onChange={setServices}
        disabled={busy}
        copy={copy}
      />
      {!services.length && <p className="connection-hint">{copy.atLeastOne}</p>}
      {!setup.configured && <p className="connection-hint">{copy.setupNeededHelp}</p>}
      <div className="connection-actions">
        <button
          type="button"
          className="set-btn primary"
          disabled={busy || !secure || !setup.configured || !services.length}
          onClick={() => {
            void onConnect({ provider: setup.provider, services }).then((account) => {
              if (account) setServices(readOnlyServices(setup))
            })
          }}
        >
          {connectionText(copy.connect, { provider })}
        </button>
        {!setup.configured && (
          <button type="button" className="set-btn" onClick={() => onSetup(setup.provider)}>
            {connectionText(copy.setupProvider, { provider })}
          </button>
        )}
      </div>
    </section>
  )
}

function AccountCard({
  account,
  setup,
  busy,
  secure,
  copy,
  onConnect,
  onDisconnect,
}: {
  account: ConnectedAccount
  setup: ConnectionProviderSetup
  busy: boolean
  secure: boolean
  copy: ConnectionsCopy
  onConnect(input: ConnectionConnectInput): Promise<ConnectedAccount | undefined>
  onDisconnect(accountId: string): Promise<boolean>
}) {
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [services, setServices] = useState(account.services)
  const base = useRef(accessKey(account.services))
  const id = useId()
  useEffect(() => {
    const next = accessKey(account.services)
    if (next === base.current) return
    const previous = base.current
    // A refresh never replaces permission choices the user is still editing.
    setServices((current) => (accessKey(current) === previous ? account.services : current))
    base.current = next
  }, [account.services])
  const dirty = accessKey(services) !== accessKey(account.services)
  usePanelActivity(
    'provider',
    `connections-access-${account.id}`,
    dirty ? { kind: 'unsaved', text: copy.unsavedAccess } : null,
  )
  const name = nameOf(account)
  const invalidTeams = (choices: ConnectionAccess[]) =>
    setup.tenant === 'consumers' && choices.some(({ service }) => service === 'teams')
  const connectDisabled = busy || !secure || !setup.configured
  return (
    <article className="connection-card" data-account-id={account.id} aria-label={name}>
      <div className="connection-card-heading">
        <div className="connection-identity">
          <h5 dir="auto">{account.displayName || account.email}</h5>
          {account.email && account.displayName !== account.email && (
            <p className="connection-email" dir="auto">
              {account.email}
            </p>
          )}
          <span className="connection-provider">{PROVIDER_NAMES[account.provider]}</span>
        </div>
        <span
          className={`connection-state ${account.status === 'connected' ? 'is-connected' : 'needs-attention'}`}
        >
          {account.status === 'connected' ? copy.connected : copy.reconnectRequired}
        </span>
      </div>
      <ul className="connection-grants" aria-label={copy.permissions}>
        {account.services.map(({ service, access }) => (
          <li key={service}>
            <span>{copy[service]}</span>
            <span>{access === 'read-write' ? copy.readWrite : copy.read}</span>
          </li>
        ))}
      </ul>
      {account.lastError && <p className="connection-error">{detailOf(account.lastError)}</p>}
      {invalidTeams(account.services) && <p className="connection-hint">{copy.teamsPersonal}</p>}
      <div className="connection-actions">
        <button
          type="button"
          className={`set-btn${account.status === 'reconnect-required' ? ' primary' : ''}`}
          aria-label={connectionText(copy.reconnectLabel, { account: name })}
          disabled={connectDisabled || invalidTeams(account.services)}
          onClick={() =>
            void onConnect({
              provider: account.provider,
              accountId: account.id,
              services: account.services,
            })
          }
        >
          {copy.reconnect}
        </button>
        <button
          type="button"
          className="set-btn"
          aria-label={connectionText(copy.manageAccessLabel, { account: name })}
          aria-expanded={editing}
          aria-controls={editing ? `${id}-access` : undefined}
          disabled={busy}
          onClick={() => {
            setEditing((value) => !value)
            setConfirm(false)
          }}
        >
          {copy.manageAccess}
        </button>
        <button
          type="button"
          className="set-btn"
          aria-label={connectionText(copy.removeLabel, { account: name })}
          aria-expanded={confirm}
          aria-controls={confirm ? `${id}-disconnect` : undefined}
          disabled={busy}
          onClick={() => setConfirm((value) => !value)}
        >
          {copy.remove}
        </button>
      </div>
      {editing && (
        <div className="connection-access-editor" id={`${id}-access`}>
          <p className="connection-hint">{copy.accessHelp}</p>
          <ServiceChoices
            setup={setup}
            value={services}
            onChange={setServices}
            disabled={busy}
            copy={copy}
          />
          {!services.length && <p className="connection-hint">{copy.atLeastOne}</p>}
          <div className="connection-actions">
            <button
              type="button"
              className="set-btn primary"
              disabled={connectDisabled || !dirty || !services.length || invalidTeams(services)}
              onClick={() => {
                void onConnect({
                  provider: account.provider,
                  accountId: account.id,
                  services,
                }).then((next) => {
                  if (next) {
                    setServices(next.services)
                    setEditing(false)
                  }
                })
              }}
            >
              {copy.updateAccess}
            </button>
            <button
              type="button"
              className="set-btn"
              disabled={busy}
              onClick={() => {
                setServices(account.services)
                setEditing(false)
              }}
            >
              {copy.keepAccess}
            </button>
          </div>
        </div>
      )}
      {confirm && (
        <div
          className="connection-confirm"
          id={`${id}-disconnect`}
          role="group"
          aria-label={copy.confirmRemove}
        >
          <strong>{copy.confirmRemove}</strong>
          <p>{copy.removeExplanation}</p>
          <div className="connection-actions">
            <button
              type="button"
              className="set-btn"
              disabled={busy}
              onClick={() => setConfirm(false)}
            >
              {copy.keepAccount}
            </button>
            <button
              type="button"
              className="set-btn connection-remove"
              disabled={busy}
              onClick={() => void onDisconnect(account.id)}
            >
              {copy.removeConfirm}
            </button>
          </div>
        </div>
      )}
    </article>
  )
}

function ProviderSetup({
  setup,
  busy,
  secure,
  copy,
  onSave,
}: {
  setup: ConnectionProviderSetup
  busy: boolean
  secure: boolean
  copy: ConnectionsCopy
  onSave(input: ConnectionSetupInput): Promise<ConnectionProviderSetup | undefined>
}) {
  const [baseline, setBaseline] = useState(setup)
  const [clientId, setClientId] = useState(setup.clientId)
  const [tenant, setTenant] = useState(setup.tenant || 'common')
  const [secret, setSecret] = useState('')
  const [clearSecret, setClearSecret] = useState(false)
  const [error, setError] = useState('')
  const dirty =
    clientId !== baseline.clientId ||
    (setup.provider === 'microsoft' && tenant !== (baseline.tenant || 'common')) ||
    !!secret ||
    clearSecret
  const reset = useCallback((next: ConnectionProviderSetup) => {
    setBaseline(next)
    setClientId(next.clientId)
    setTenant(next.tenant || 'common')
    setSecret('')
    setClearSecret(false)
    setError('')
  }, [])
  useEffect(() => {
    if (!dirty) reset(setup)
  }, [setup, dirty, reset])
  usePanelActivity(
    'provider',
    `connections-setup-${setup.provider}`,
    dirty ? { kind: 'unsaved', text: copy.unsavedSetup } : null,
  )
  const provider = PROVIDER_NAMES[setup.provider]
  const tenantMode = TENANTS.includes(tenant) ? tenant : 'specific'
  return (
    <form
      className="connection-setup-form"
      data-setup-provider={setup.provider}
      aria-label={connectionText(copy.setupProvider, { provider })}
      onSubmit={(event) => {
        event.preventDefault()
        if (busy || !secure || !dirty) return
        if (!clientId.trim()) {
          setError(copy.clientIdRequired)
          return
        }
        if (
          setup.provider === 'microsoft' &&
          !TENANTS.includes(tenant) &&
          !TENANT_ID.test(tenant.trim())
        ) {
          setError(copy.tenantInvalid)
          return
        }
        setError('')
        void onSave({
          provider: setup.provider,
          clientId: clientId.trim(),
          ...(setup.provider === 'microsoft' ? { tenant: tenant.trim() } : {}),
          ...(setup.provider === 'google' && secret && !clearSecret
            ? { clientSecret: secret }
            : {}),
          ...(setup.provider === 'google' && clearSecret ? { clearClientSecret: true } : {}),
        }).then((next) => {
          if (next) reset(next)
        })
      }}
    >
      <h5>{provider}</h5>
      <p className="connection-hint">
        {setup.provider === 'google' ? copy.googleSetup : copy.microsoftSetup}
      </p>
      <fieldset disabled={busy}>
        <label className="connection-field">
          <span>{copy.clientId}</span>
          <input
            className="set-input"
            value={clientId}
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setClientId(event.target.value)}
          />
        </label>
        {setup.provider === 'microsoft' ? (
          <>
            <label className="connection-field">
              <span>{copy.accountType}</span>
              <select
                className="set-input"
                value={tenantMode}
                onChange={(event) =>
                  setTenant(event.target.value === 'specific' ? '' : event.target.value)
                }
              >
                <option value="common">{copy.tenantCommon}</option>
                <option value="organizations">{copy.tenantOrganizations}</option>
                <option value="consumers">{copy.tenantConsumers}</option>
                <option value="specific">{copy.tenantSpecific}</option>
              </select>
            </label>
            {tenantMode === 'specific' && (
              <label className="connection-field">
                <span>{copy.tenantId}</span>
                <input
                  className="set-input"
                  value={tenant}
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="00000000-0000-0000-0000-000000000000"
                  onChange={(event) => setTenant(event.target.value)}
                />
              </label>
            )}
          </>
        ) : (
          <>
            <label className="connection-field">
              <span>{copy.clientSecret}</span>
              <input
                className="set-input"
                type="password"
                value={secret}
                disabled={clearSecret}
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setSecret(event.target.value)}
              />
              <small>{copy.secretHint}</small>
            </label>
            <p className="connection-hint">
              {setup.hasClientSecret ? copy.secretSaved : copy.noSecret}
            </p>
            {setup.hasClientSecret && (
              <label className="connection-checkbox">
                <input
                  type="checkbox"
                  checked={clearSecret}
                  onChange={(event) => {
                    setClearSecret(event.target.checked)
                    setSecret('')
                  }}
                />
                <span>{copy.clearSecret}</span>
              </label>
            )}
          </>
        )}
      </fieldset>
      {error && (
        <p className="connection-error" role="alert">
          {error}
        </p>
      )}
      <div className="connection-actions">
        <button type="submit" className="set-btn primary" disabled={busy || !secure || !dirty}>
          {connectionText(copy.saveSetup, { provider })}
        </button>
        {dirty && (
          <button type="button" className="set-btn" disabled={busy} onClick={() => reset(setup)}>
            {copy.discardSetup}
          </button>
        )}
      </div>
    </form>
  )
}

/** OAuth stays in the main process. This surface receives only public account metadata. */
export function ConnectionsSettings() {
  const { lang } = useI18n()
  const copy = connectionsCopy[lang]
  const api = window.nawaConnections
  const [snapshot, setSnapshot] = useState<ConnectionsSnapshot | null>(null)
  const [operation, setOperation] = useState<Operation | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [setupOpen, setSetupOpen] = useState(false)
  const setupArea = useRef<HTMLDetailsElement>(null)
  const live = useRef(false)
  const readSequence = useRef(0)
  const pending = useRef<Operation | null>(null)
  const cancelRequested = useRef(false)
  const refresh = useCallback(async () => {
    if (!api) return
    const ticket = ++readSequence.current
    try {
      const next = await api.get()
      if (live.current && ticket === readSequence.current) setSnapshot(next)
    } catch (cause) {
      // A superseded read must not replace a newer success with a stale error.
      if (live.current && ticket === readSequence.current) throw cause
    }
  }, [api])
  const invalidateReads = useCallback(() => {
    readSequence.current++
  }, [])
  const report = (fallback: string, cause: unknown) => {
    if (!live.current) return
    const detail = detailOf(cause)
    setError(detail && detail !== fallback ? `${fallback} ${detail}` : fallback)
  }
  useEffect(() => {
    live.current = true
    const read = () =>
      void refresh().catch((cause) => {
        if (live.current) setError(detailOf(cause) || copy.loadFailed)
      })
    read()
    const off = api?.onChanged(read)
    return () => {
      live.current = false
      invalidateReads()
      off?.()
    }
  }, [api, refresh, invalidateReads, copy.loadFailed])
  const connecting = operation?.kind === 'connect' ? operation.provider : snapshot?.connecting
  const busy = !!operation || !!snapshot?.connecting || cancelling
  const storageReady = !!snapshot?.secureStorageAvailable && !snapshot.storageError
  const attention =
    !!error ||
    (snapshot && !snapshot.secureStorageAvailable) ||
    !!snapshot?.storageError ||
    snapshot?.accounts.some((account) => account.status === 'reconnect-required')
  usePanelActivity(
    'provider',
    'connections',
    busy
      ? {
          kind: 'busy',
          text: connecting
            ? connectionText(copy.signingIn, { provider: PROVIDER_NAMES[connecting] })
            : copy.working,
        }
      : attention
        ? { kind: 'attention', text: error || copy.attention }
        : null,
  )
  const begin = (next: Operation) => {
    if (!api || !storageReady || pending.current || snapshot?.connecting || cancelling) return false
    pending.current = next
    setOperation(next)
    setError('')
    setNotice('')
    return true
  }
  const finish = async () => {
    await refresh().catch((cause) => report(copy.loadFailed, cause))
    pending.current = null
    if (live.current) setOperation(null)
  }
  const connect = async (input: ConnectionConnectInput) => {
    if (!begin({ kind: 'connect', provider: input.provider, accountId: input.accountId }) || !api)
      return
    cancelRequested.current = false
    try {
      const account = await api.connect(input)
      if (live.current) {
        readSequence.current++
        setSnapshot((current) =>
          current
            ? {
                ...current,
                connecting: undefined,
                accounts: [...current.accounts.filter((item) => item.id !== account.id), account],
              }
            : current,
        )
        setNotice(connectionText(copy.accountConnected, { account: nameOf(account) }))
      }
      return account
    } catch (cause) {
      if (cancelRequested.current || detailOf(cause) === 'Sign-in cancelled.') {
        if (live.current) setNotice(copy.cancelled)
      } else report(copy.connectFailed, cause)
      if (live.current)
        setSnapshot((current) => (current ? { ...current, connecting: undefined } : current))
      return undefined
    } finally {
      await finish()
    }
  }
  const cancel = async () => {
    if (!api || cancelling) return
    cancelRequested.current = true
    setCancelling(true)
    setError('')
    try {
      await api.cancel()
      if (live.current) {
        readSequence.current++
        setSnapshot((current) => (current ? { ...current, connecting: undefined } : current))
        setNotice(copy.cancelled)
      }
      await refresh()
    } catch (cause) {
      cancelRequested.current = false
      report(copy.cancelFailed, cause)
    } finally {
      if (live.current) setCancelling(false)
    }
  }
  const configure = async (input: ConnectionSetupInput) => {
    if (!begin({ kind: 'configure', provider: input.provider }) || !api) return
    try {
      const next = await api.configure(input)
      if (live.current) {
        readSequence.current++
        setSnapshot(next)
        setNotice(connectionText(copy.setupSaved, { provider: PROVIDER_NAMES[input.provider] }))
      }
      return next.providers.find((provider) => provider.provider === input.provider)
    } catch (cause) {
      report(copy.setupFailed, cause)
      return undefined
    } finally {
      await finish()
    }
  }
  const disconnect = async (accountId: string) => {
    if (!begin({ kind: 'disconnect', accountId }) || !api) return false
    try {
      await api.disconnect(accountId)
      if (live.current) {
        readSequence.current++
        setSnapshot((current) =>
          current
            ? {
                ...current,
                accounts: current.accounts.filter((account) => account.id !== accountId),
              }
            : current,
        )
        setNotice(copy.removed)
      }
      return true
    } catch (cause) {
      report(copy.disconnectFailed, cause)
      return false
    } finally {
      await finish()
    }
  }
  const setupFor = (provider: ConnectionProvider): ConnectionProviderSetup =>
    snapshot?.providers.find((item) => item.provider === provider) ?? EMPTY_SETUPS[provider]
  const showSetup = (provider: ConnectionProvider) => {
    setSetupOpen(true)
    requestAnimationFrame(() =>
      setupArea.current
        ?.querySelector<HTMLInputElement>(`[data-setup-provider="${provider}"] input`)
        ?.focus(),
    )
  }
  return (
    <section className="connections-settings" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <h3 className="set-pane-title">{copy.title}</h3>
      <p className="connection-intro">{copy.intro}</p>
      {!api ? (
        <p className="connection-hint" role="status">
          {copy.desktopOnly}
        </p>
      ) : (
        <>
          {error && (
            <div className="connection-feedback is-error" role="alert">
              <p>{error}</p>
              <button
                type="button"
                className="set-btn"
                onClick={() => {
                  setError('')
                  if (!snapshot) void refresh().catch((cause) => report(copy.loadFailed, cause))
                }}
              >
                {snapshot ? copy.dismiss : copy.retry}
              </button>
            </div>
          )}
          {notice && (
            <p className="connection-feedback" role="status">
              {notice}
            </p>
          )}
          {!snapshot && !error && <p role="status">{copy.loading}</p>}
          {snapshot && (
            <>
              {!storageReady && (
                <div className="connection-feedback is-error" role="alert">
                  <p>{copy.secureUnavailable}</p>
                  {snapshot.storageError && <p>{detailOf(snapshot.storageError)}</p>}
                  <button
                    type="button"
                    className="set-btn"
                    disabled={busy}
                    onClick={() => {
                      setError('')
                      void refresh().catch((cause) => report(copy.loadFailed, cause))
                    }}
                  >
                    {copy.retry}
                  </button>
                </div>
              )}
              {connecting && (
                <div className="connection-feedback connection-sign-in" role="status">
                  <strong>
                    {connectionText(copy.signingIn, { provider: PROVIDER_NAMES[connecting] })}
                  </strong>
                  <p>{copy.browserInstruction}</p>
                  <button
                    type="button"
                    className="set-btn"
                    disabled={cancelling}
                    onClick={() => void cancel()}
                  >
                    {cancelling ? copy.cancelling : copy.cancelSignIn}
                  </button>
                </div>
              )}
              {operation && operation.kind !== 'connect' && (
                <p role="status" className="connection-feedback">
                  {operation.kind === 'configure' ? copy.savingSetup : copy.working}
                </p>
              )}
              <section className="connection-group" aria-label={copy.yourAccounts}>
                <h4>{copy.yourAccounts}</h4>
                {!snapshot.accounts.length && !snapshot.storageError && (
                  <p className="connection-hint">{copy.noAccounts}</p>
                )}
                {snapshot.accounts.map((account) => (
                  <AccountCard
                    key={account.id}
                    account={account}
                    setup={setupFor(account.provider)}
                    busy={busy}
                    secure={storageReady}
                    copy={copy}
                    onConnect={connect}
                    onDisconnect={disconnect}
                  />
                ))}
              </section>
              <section className="connection-group" aria-label={copy.addAccount}>
                <h4>{copy.addAccount}</h4>
                <p className="connection-hint">{copy.readOnlyDefault}</p>
                {PROVIDERS.map((provider) => (
                  <AddAccount
                    key={provider}
                    setup={setupFor(provider)}
                    busy={busy}
                    secure={storageReady}
                    copy={copy}
                    onConnect={connect}
                    onSetup={showSetup}
                  />
                ))}
                <p className="connection-hint">{copy.permissionNote}</p>
              </section>
              <details
                ref={setupArea}
                className="set-disclosure connection-setup"
                open={setupOpen}
                onToggle={(event) => setSetupOpen(event.currentTarget.open)}
              >
                <summary>{copy.providerSetup}</summary>
                <p className="connection-hint">{copy.setupIntro}</p>
                <p className="connection-hint">{copy.setupChanges}</p>
                {PROVIDERS.map((provider) => (
                  <ProviderSetup
                    key={provider}
                    setup={setupFor(provider)}
                    busy={busy}
                    secure={storageReady}
                    copy={copy}
                    onSave={configure}
                  />
                ))}
              </details>
            </>
          )}
        </>
      )}
    </section>
  )
}
