import { randomUUID } from 'node:crypto'
import type {
  ConnectedAccount,
  ConnectionConnectInput,
  ConnectionProvider,
  ConnectionsSnapshot,
  ConnectionSetupInput,
} from '../../shared/connections-api'
import type { AgentConnections, ConnectionCall, OAuthClientConfig, StoredConnection } from './types'
import { ConnectionVault } from './vault'
import {
  assertOperation,
  grantedAccess,
  objectValue,
  parseAccess,
  providerValue,
  validateClient,
  WRITE_OPERATIONS,
} from './catalog'
import { authorizeConnection, refreshAuthorization } from './oauth'
import { connectionTransport, type ConnectionFetch } from './http'
import { ConnectionError, safeConnectionError } from './errors'
import { executeConnectionOperation } from './providers'

function publicAccount(value: ConnectedAccount): ConnectedAccount {
  return {
    id: value.id,
    provider: value.provider,
    email: value.email,
    displayName: value.displayName,
    services: value.services.map(({ service, access }) => ({ service, access })),
    status: value.status,
    connectedAt: value.connectedAt,
    updatedAt: value.updatedAt,
    ...(value.lastError ? { lastError: value.lastError } : {}),
  }
}

interface ServiceOptions {
  vault: ConnectionVault
  openExternal: (url: string) => Promise<void>
  fetcher?: ConnectionFetch
  changed?: () => void
  defaults?: Partial<Record<ConnectionProvider, OAuthClientConfig>>
  authorize?: typeof authorizeConnection
  refresh?: typeof refreshAuthorization
}

/** The broker is owned by Electron main. Renderer APIs receive metadata; agent tools receive results. */
export class ConnectionsService implements AgentConnections {
  private connecting?: { provider: ConnectionProvider; controller: AbortController }
  private readonly accounts = new Map<string, AbortController>()
  private readonly refreshing = new Map<string, Promise<string>>()
  private readonly fetcher: ConnectionFetch
  private closed = false
  constructor(private readonly options: ServiceOptions) {
    this.fetcher = options.fetcher ?? globalThis.fetch
  }

  private data() {
    if (this.closed) throw new ConnectionError('not-connected', 'Nawa connections have closed.')
    try {
      return this.options.vault.read()
    } catch {
      throw new ConnectionError(
        'storage-unavailable',
        'Connected account storage could not be unlocked. Unlock the OS keyring and try again.',
      )
    }
  }
  private save(value: ReturnType<ConnectionsService['data']>) {
    try {
      this.options.vault.write(value)
    } catch {
      throw new ConnectionError(
        'storage-unavailable',
        'Connected account data could not be saved securely. Unlock the OS keyring and check the Nawa data directory.',
      )
    }
  }
  private notify() {
    this.options.changed?.()
  }
  private client(provider: ConnectionProvider) {
    return this.data().clients[provider] ?? this.options.defaults?.[provider]
  }
  private controller(id: string) {
    let controller = this.accounts.get(id)
    if (!controller) {
      controller = new AbortController()
      this.accounts.set(id, controller)
    }
    return controller
  }
  private invalidate(id: string) {
    this.accounts.get(id)?.abort()
    this.accounts.delete(id)
    this.refreshing.delete(id)
  }

  get(): ConnectionsSnapshot {
    let data: ReturnType<ConnectionsService['data']> = { version: 1, clients: {}, connections: [] }
    let storageError: string | undefined
    try {
      data = this.data()
    } catch (error) {
      storageError = safeConnectionError(error).message
    }
    return {
      accounts: data.connections.map((item) => publicAccount(item.account)),
      providers: (['google', 'microsoft'] as const).map((provider) => {
        let value = data.clients[provider] ?? this.options.defaults?.[provider]
        let configured = false
        try {
          if (value) {
            value = validateClient(value)
            configured = true
          }
        } catch {
          /* The setup form can correct incomplete configuration. */
        }
        return {
          provider,
          clientId: value?.clientId ?? '',
          tenant: value?.tenant ?? 'common',
          hasClientSecret: !!value?.clientSecret,
          configured,
        }
      }),
      secureStorageAvailable: this.options.vault.cipher.available(),
      ...(storageError ? { storageError } : {}),
      ...(this.connecting ? { connecting: this.connecting.provider } : {}),
    }
  }

  list(): ConnectedAccount[] {
    return this.data().connections.map((item) => publicAccount(item.account))
  }

  configure(raw: ConnectionSetupInput): ConnectionsSnapshot {
    const input = objectValue(raw, [
      'provider',
      'clientId',
      'tenant',
      'clientSecret',
      'clearClientSecret',
    ])
    const provider = providerValue(input.provider)
    if (
      typeof input.clientId !== 'string' ||
      (input.tenant !== undefined && typeof input.tenant !== 'string') ||
      (input.clientSecret !== undefined && typeof input.clientSecret !== 'string') ||
      (input.clearClientSecret !== undefined && typeof input.clearClientSecret !== 'boolean')
    )
      throw new ConnectionError('invalid-request', 'Enter valid provider setup details.')
    if (this.connecting)
      throw new ConnectionError(
        'invalid-request',
        'Finish or cancel sign-in before changing provider setup.',
      )
    const existing = this.client(provider)
    let client: OAuthClientConfig
    try {
      client = validateClient({
        provider,
        clientId: input.clientId,
        tenant: (input.tenant as string | undefined) ?? existing?.tenant ?? 'common',
        clientSecret: input.clearClientSecret
          ? undefined
          : input.clientSecret === undefined
            ? input.clientId.trim() === existing?.clientId.trim()
              ? existing?.clientSecret
              : undefined
            : (input.clientSecret as string),
      })
    } catch {
      throw new ConnectionError(
        'invalid-request',
        'Check the client ID, tenant, and optional Google Desktop credential. Microsoft uses a public desktop client without a secret.',
      )
    }
    const data = this.data()
    data.clients[provider] = client
    this.save(data)
    this.notify()
    return this.get()
  }

  async connect(raw: ConnectionConnectInput): Promise<ConnectedAccount> {
    const input = objectValue(raw, ['provider', 'services', 'accountId'])
    const provider = providerValue(input.provider)
    let services: ConnectionConnectInput['services']
    try {
      services = parseAccess(input.services, provider)
    } catch {
      throw new ConnectionError(
        'invalid-request',
        'Choose one or more services and their access levels for this provider.',
      )
    }
    if (input.accountId !== undefined && typeof input.accountId !== 'string')
      throw new ConnectionError('invalid-request', 'Choose an existing account to reconnect.')
    if (this.connecting)
      throw new ConnectionError('invalid-request', 'Another sign-in is already in progress.')
    if (!this.options.vault.cipher.available())
      throw new ConnectionError(
        'storage-unavailable',
        'OS secure storage is unavailable. Enable or unlock the system keyring before connecting.',
      )
    const client = this.client(provider)
    if (!client)
      throw new ConnectionError(
        'setup-required',
        'Complete Provider setup in Settings → Connections before signing in.',
      )
    const initial = this.data()
    const expected = input.accountId
      ? initial.connections.find((item) => item.account.id === input.accountId)
      : undefined
    if (input.accountId && (!expected || expected.account.provider !== provider))
      throw new ConnectionError('not-connected', 'The account to reconnect is no longer available.')
    if (!expected && initial.connections.length >= 32)
      throw new ConnectionError(
        'invalid-request',
        'Remove an unused connected account before adding another.',
      )
    const controller = new AbortController()
    this.connecting = { provider, controller }
    this.notify()
    try {
      const granted = await (this.options.authorize ?? authorizeConnection)(
        client,
        services,
        this.options.openExternal,
        controller.signal,
        this.fetcher,
      )
      controller.signal.throwIfAborted()
      const data = this.data()
      if (
        expected &&
        (!data.connections.some((item) => item.account.id === expected.account.id) ||
          expected.subject !== granted.identity.subject)
      )
        throw new ConnectionError(
          'invalid-request',
          'Reconnect using the same account. Use Connect another account to add a different identity.',
        )
      const prior = expected
        ? data.connections.find((item) => item.account.id === expected.account.id)
        : data.connections.find(
            (item) =>
              item.account.provider === provider && item.subject === granted.identity.subject,
          )
      if (prior && !expected)
        throw new ConnectionError(
          'invalid-request',
          'This account is already connected. Use Manage access or Reconnect on its existing account card.',
        )
      const actualAccess = grantedAccess(services, granted.tokens.scopes)
      if (!actualAccess.length)
        throw new ConnectionError(
          'permission-denied',
          'None of the selected services received the required permissions. Review consent and try again.',
        )
      const now = new Date().toISOString()
      const account: ConnectedAccount = {
        id: prior?.account.id ?? randomUUID(),
        provider,
        email: granted.identity.email,
        displayName: granted.identity.displayName,
        services: actualAccess,
        status: 'connected',
        connectedAt: prior?.account.connectedAt ?? now,
        updatedAt: now,
      }
      const sameClient =
        prior?.client.clientId === granted.client.clientId &&
        prior?.client.tenant === granted.client.tenant
      const record: StoredConnection = {
        account,
        subject: granted.identity.subject,
        client: granted.client,
        ...granted.tokens,
        refreshToken: granted.tokens.refreshToken ?? (sameClient ? prior?.refreshToken : undefined),
      }
      data.connections = data.connections.filter((item) => item.account.id !== account.id)
      data.connections.push(record)
      this.save(data)
      this.invalidate(account.id)
      return publicAccount(account)
    } catch (error) {
      if (controller.signal.aborted) throw new ConnectionError('cancelled', 'Sign-in cancelled.')
      throw safeConnectionError(error)
    } finally {
      if (this.connecting?.controller === controller) this.connecting = undefined
      this.notify()
    }
  }

  cancel(): void {
    this.connecting?.controller.abort()
  }

  disconnect(id: string): void {
    if (typeof id !== 'string' || id.length > 128)
      throw new ConnectionError('invalid-request', 'Choose the account to disconnect.')
    const data = this.data()
    data.connections = data.connections.filter((item) => item.account.id !== id)
    this.save(data)
    this.invalidate(id)
    this.notify()
  }

  private requireAccount(id: string): StoredConnection {
    const value = this.data().connections.find((item) => item.account.id === id)
    if (!value)
      throw new ConnectionError(
        'not-connected',
        'This account is not connected. Open Settings → Connections to sign in.',
      )
    if (value.account.status !== 'connected')
      throw new ConnectionError(
        'reconnect-required',
        'Reconnect this account in Settings → Connections before continuing.',
      )
    return value
  }

  private markReconnect(id: string) {
    const data = this.data()
    const account = data.connections.find((item) => item.account.id === id)?.account
    if (account) {
      account.status = 'reconnect-required'
      account.updatedAt = new Date().toISOString()
      account.lastError = 'Authorization expired or was revoked. Reconnect this account.'
      this.save(data)
      this.notify()
    }
  }

  private async token(id: string, force: boolean, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted()
    const record = this.requireAccount(id)
    if (!force && record.accessToken && record.expiresAt > Date.now() + 60_000)
      return record.accessToken
    let pending = this.refreshing.get(id)
    if (!pending) {
      const lifetime = this.controller(id)
      pending = (async () => {
        if (!record.refreshToken) {
          this.markReconnect(id)
          throw new ConnectionError(
            'reconnect-required',
            'This sign-in has expired. Reconnect the account to continue.',
          )
        }
        try {
          const refreshed = await (this.options.refresh ?? refreshAuthorization)(
            record.client,
            record.refreshToken,
            record.scopes,
            lifetime.signal,
            this.fetcher,
          )
          lifetime.signal.throwIfAborted()
          const data = this.data()
          const current = data.connections.find((item) => item.account.id === id)
          if (
            !current ||
            current.refreshToken !== record.refreshToken ||
            current.client.clientId !== record.client.clientId
          )
            throw new ConnectionError(
              'cancelled',
              'The account changed while refreshing authorization. Try the request again.',
            )
          Object.assign(current, {
            ...refreshed,
            refreshToken: refreshed.refreshToken ?? current.refreshToken,
          })
          current.account.services = grantedAccess(current.account.services, refreshed.scopes)
          if (!current.account.services.length) {
            this.markReconnect(id)
            throw new ConnectionError(
              'reconnect-required',
              'The account permissions changed. Reconnect it to select access again.',
            )
          }
          this.save(data)
          this.notify()
          return current.accessToken
        } catch (error) {
          if (
            !lifetime.signal.aborted &&
            error instanceof ConnectionError &&
            error.code === 'reconnect-required'
          )
            this.markReconnect(id)
          throw safeConnectionError(error)
        }
      })()
      this.refreshing.set(id, pending)
      void pending
        .finally(() => {
          if (this.refreshing.get(id) === pending) this.refreshing.delete(id)
        })
        .catch(() => {})
    }
    const token = await pending
    signal.throwIfAborted()
    return token
  }

  async execute(call: ConnectionCall, signal: AbortSignal): Promise<unknown> {
    let accountLifetime: AbortController | undefined
    try {
      const record = this.requireAccount(call.accountId)
      accountLifetime = this.controller(call.accountId)
      assertOperation(call, record.account.provider)
      const writing = WRITE_OPERATIONS.has(call.operation)
      const permitted = () => {
        const permission = this.requireAccount(call.accountId).account.services.find(
          (item) => item.service === call.service,
        )
        if (!permission || (writing && permission.access !== 'read-write'))
          throw new ConnectionError(
            'permission-denied',
            'This service or write access is not enabled on the selected account. Change access in Settings → Connections.',
          )
      }
      permitted()
      const combined = AbortSignal.any([signal, accountLifetime.signal])
      const transport = connectionTransport(
        call.service,
        async (force) => {
          const token = await this.token(call.accountId, force, combined)
          permitted()
          return token
        },
        combined,
        this.fetcher,
        call.accountId + ':' + call.service,
      )
      const result = await executeConnectionOperation(
        call.service,
        call.operation,
        call.args,
        transport,
        combined,
      )
      // Preserve an acknowledged write result, even if Stop arrived immediately after commit.
      if (!writing) {
        combined.throwIfAborted()
        permitted()
      }
      return result
    } catch (error) {
      if (
        error instanceof ConnectionError &&
        error.code === 'reconnect-required' &&
        accountLifetime &&
        !accountLifetime.signal.aborted &&
        this.accounts.get(call.accountId) === accountLifetime
      )
        this.markReconnect(call.accountId)
      if (signal.aborted)
        throw new ConnectionError(
          'cancelled',
          'The request was stopped. If it changed a message or file, check the destination before retrying.',
        )
      if (accountLifetime?.signal.aborted)
        throw new ConnectionError(
          'cancelled',
          'The account connection changed during this request. If it changed a message or file, check the destination before retrying.',
        )
      throw safeConnectionError(error)
    }
  }

  dispose(): void {
    this.closed = true
    this.cancel()
    for (const controller of this.accounts.values()) controller.abort()
    this.accounts.clear()
  }
}
