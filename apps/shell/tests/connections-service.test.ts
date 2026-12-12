import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConnectionsService } from '../src/main/connections/service'
import { ConnectionVault } from '../src/main/connections/vault'
import type { ConnectionData, OAuthClientConfig } from '../src/main/connections/types'
import { ConnectionError } from '../src/main/connections/errors'
import type { OAuthTokens } from '../src/main/connections/oauth'
import { executeConnectionOperation } from '../src/main/connections/providers'

vi.mock('../src/main/connections/providers', () => ({
  executeConnectionOperation: vi.fn(async (_service, _operation, _args, transport) =>
    transport.json('/users/me/messages'),
  ),
}))

let directory: string
let vault: ConnectionVault
const client: OAuthClientConfig = {
  provider: 'google',
  clientId: 'test.apps.googleusercontent.com',
  tenant: 'common',
  clientSecret: 'test-desktop-credential',
}
const scope = 'https://www.googleapis.com/auth/gmail.readonly'
const tokens: OAuthTokens = {
  accessToken: 'test-access-secret',
  refreshToken: 'test-refresh-secret',
  expiresAt: Date.now() + 3_600_000,
  scopes: [scope],
}
function fixtureData(expired = false): ConnectionData {
  return {
    version: 1,
    clients: { google: { ...client } },
    connections: [
      {
        account: {
          id: 'account-one',
          provider: 'google',
          email: 'one@example.com',
          displayName: 'Account One',
          services: [{ service: 'gmail', access: 'read' }],
          status: 'connected',
          connectedAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        subject: 'google-subject-one',
        client: { ...client },
        ...tokens,
        expiresAt: expired ? 0 : Date.now() + 3_600_000,
      },
    ],
  }
}
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'nawa-connection-service-'))
  vault = new ConnectionVault(join(directory, 'accounts.enc'), {
    available: () => true,
    // The core test suite separately exercises real AEAD ciphertext. This test isolates broker state transitions.
    encrypt: (value) => Buffer.from(value).map((byte) => byte ^ 0xa5),
    decrypt: (value) =>
      Buffer.from(value)
        .map((byte) => byte ^ 0xa5)
        .toString('utf8'),
  })
  vi.mocked(executeConnectionOperation).mockClear()
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))
function service(options: Partial<ConstructorParameters<typeof ConnectionsService>[0]> = {}) {
  return new ConnectionsService({ vault, openExternal: async () => {}, ...options })
}
const call = {
  accountId: 'account-one',
  service: 'gmail' as const,
  operation: 'mail.search' as const,
  args: {},
}

describe('connected-account broker', () => {
  it('normalizes valid environment defaults before returning public provider setup', () => {
    const broker = service({
      defaults: {
        microsoft: {
          provider: 'microsoft',
          clientId: '00000000-0000-0000-0000-000000000000',
          tenant: 'CONSUMERS',
        },
      },
    })
    expect(broker.get().providers.find((item) => item.provider === 'microsoft')).toMatchObject({
      tenant: 'consumers',
      configured: true,
    })
  })
  it('returns public metadata without access, refresh or client credentials', () => {
    vault.write(fixtureData())
    const broker = service()
    const snapshot = broker.get()
    expect(snapshot.providers[0].hasClientSecret).toBe(true)
    for (const value of [JSON.stringify(snapshot), JSON.stringify(broker.list())]) {
      expect(value).not.toContain(tokens.accessToken)
      expect(value).not.toContain(tokens.refreshToken)
      expect(value).not.toContain(client.clientSecret)
      expect(value).not.toContain('google-subject-one')
    }
    expect(readFileSync(vault.path).includes(Buffer.from(tokens.refreshToken!))).toBe(false)
  })
  it('preserves a stored setup credential when omitted and removes it only explicitly', () => {
    vault.write(fixtureData())
    const broker = service()
    broker.configure({ provider: 'google', clientId: client.clientId })
    expect(vault.read().clients.google?.clientSecret).toBe(client.clientSecret)
    broker.configure({ provider: 'google', clientId: client.clientId, clearClientSecret: true })
    expect(vault.read().clients.google?.clientSecret).toBeUndefined()
  })
  it('rejects disconnected accounts, cross-provider services, and writes on a read-only grant before any API call', async () => {
    vault.write(fixtureData())
    const fetcher = vi.fn<typeof fetch>()
    const broker = service({ fetcher })
    const signal = new AbortController().signal
    await expect(broker.execute({ ...call, accountId: 'missing' }, signal)).rejects.toMatchObject({
      code: 'not-connected',
    })
    await expect(broker.execute({ ...call, service: 'outlook' }, signal)).rejects.toMatchObject({
      code: 'permission-denied',
    })
    await expect(broker.execute({ ...call, operation: 'mail.send' }, signal)).rejects.toMatchObject(
      { code: 'permission-denied' },
    )
    expect(fetcher).not.toHaveBeenCalled()
    expect(executeConnectionOperation).not.toHaveBeenCalled()
  })
  it("does not reuse another application's credential when its client ID changes", () => {
    vault.write(fixtureData())
    const broker = service()
    broker.configure({ provider: 'google', clientId: 'different.apps.googleusercontent.com' })
    expect(vault.read().clients.google?.clientSecret).toBeUndefined()
    expect(vault.read().connections[0].client.clientSecret).toBe(client.clientSecret)
  })
  it('persists actual partial consent instead of the requested write access', async () => {
    vault.write({ version: 1, clients: { google: client }, connections: [] })
    const authorize = vi.fn().mockResolvedValue({
      client,
      tokens,
      identity: { subject: 'new-user', email: 'new@example.com', displayName: 'New' },
    })
    const broker = service({ authorize })
    const account = await broker.connect({
      provider: 'google',
      services: [{ service: 'gmail', access: 'read-write' }],
    })
    expect(account.services).toEqual([{ service: 'gmail', access: 'read' }])
    expect(account).not.toHaveProperty('accessToken')
  })
  it('rejects a different identity during reconnect without replacing the saved account', async () => {
    vault.write(fixtureData())
    const authorize = vi.fn().mockResolvedValue({
      client,
      tokens,
      identity: { subject: 'wrong-user', email: 'wrong@example.com', displayName: 'Wrong' },
    })
    const broker = service({ authorize })
    await expect(
      broker.connect({
        provider: 'google',
        accountId: 'account-one',
        services: [{ service: 'gmail', access: 'read' }],
      }),
    ).rejects.toMatchObject({ code: 'invalid-request' })
    expect(broker.list()).toHaveLength(1)
    expect(broker.list()[0].email).toBe('one@example.com')
  })
  it('does not silently replace service choices when adding an already-connected identity', async () => {
    vault.write(fixtureData())
    const authorize = vi.fn().mockResolvedValue({
      client,
      tokens,
      identity: { subject: 'google-subject-one', email: 'one@example.com', displayName: 'One' },
    })
    const broker = service({ authorize })
    await expect(
      broker.connect({
        provider: 'google',
        services: [{ service: 'google-drive', access: 'read' }],
      }),
    ).rejects.toMatchObject({ code: 'invalid-request' })
    expect(broker.list()[0].services).toEqual([{ service: 'gmail', access: 'read' }])
  })
  it('cancels a pending sign-in without saving a partial connection', async () => {
    vault.write({ version: 1, clients: { google: client }, connections: [] })
    const authorize = vi.fn(
      (_client, _services, _open, signal: AbortSignal) =>
        new Promise<never>((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
        ),
    )
    const broker = service({ authorize })
    const connecting = broker.connect({
      provider: 'google',
      services: [{ service: 'gmail', access: 'read' }],
    })
    expect(broker.get().connecting).toBe('google')
    broker.cancel()
    await expect(connecting).rejects.toMatchObject({ code: 'cancelled' })
    expect(broker.get().connecting).toBeUndefined()
    expect(broker.list()).toEqual([])
  })
  it('coalesces concurrent refreshes, persists rotated refresh tokens, and uses the new access token', async () => {
    vault.write(fixtureData(true))
    let resolve!: (tokens: OAuthTokens) => void
    const refresh = vi.fn(
      () =>
        new Promise<OAuthTokens>((done) => {
          resolve = done
        }),
    )
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => new Response('{"messages":[]}'))
    const broker = service({ refresh, fetcher })
    const one = broker.execute(call, new AbortController().signal)
    const two = broker.execute(call, new AbortController().signal)
    expect(refresh).toHaveBeenCalledTimes(1)
    resolve({ ...tokens, accessToken: 'rotated-access', refreshToken: 'rotated-refresh' })
    await Promise.all([one, two])
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(vault.read().connections[0].refreshToken).toBe('rotated-refresh')
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).get('authorization')).toBe(
      'Bearer rotated-access',
    )
  })
  it('cannot resurrect an account disconnected while a refresh was in flight', async () => {
    vault.write(fixtureData(true))
    let resolve!: (tokens: OAuthTokens) => void
    const refresh = vi.fn(
      () =>
        new Promise<OAuthTokens>((done) => {
          resolve = done
        }),
    )
    const fetcher = vi.fn<typeof fetch>()
    const broker = service({ refresh, fetcher })
    const execution = broker.execute(call, new AbortController().signal)
    expect(refresh).toHaveBeenCalledTimes(1)
    broker.disconnect('account-one')
    resolve(tokens)
    await expect(execution).rejects.toBeInstanceOf(ConnectionError)
    expect(broker.list()).toEqual([])
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('rechecks write access after refreshed consent is reduced', async () => {
    const data = fixtureData(true)
    data.connections[0].account.services = [{ service: 'gmail', access: 'read-write' }]
    data.connections[0].scopes = [scope, 'https://www.googleapis.com/auth/gmail.compose']
    vault.write(data)
    const fetcher = vi.fn<typeof fetch>()
    const broker = service({ fetcher, refresh: vi.fn().mockResolvedValue(tokens) })
    await expect(
      broker.execute({ ...call, operation: 'mail.send' }, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'permission-denied' })
    expect(fetcher).not.toHaveBeenCalled()
    expect(broker.list()[0].services[0].access).toBe('read')
  })
  it('does not mark a fresh reconnect invalid when an older refresh fails afterward', async () => {
    vault.write(fixtureData(true))
    let reject!: (error: Error) => void
    const refresh = vi.fn(
      () =>
        new Promise<OAuthTokens>((_resolve, fail) => {
          reject = fail
        }),
    )
    const authorize = vi.fn().mockResolvedValue({
      client,
      tokens: { ...tokens, accessToken: 'fresh-reconnect' },
      identity: { subject: 'google-subject-one', email: 'one@example.com', displayName: 'One' },
    })
    const fetcher = vi.fn<typeof fetch>()
    const broker = service({ refresh, authorize, fetcher })
    const execution = broker.execute(call, new AbortController().signal)
    await broker.connect({
      provider: 'google',
      accountId: 'account-one',
      services: [{ service: 'gmail', access: 'read' }],
    })
    reject(new ConnectionError('reconnect-required', 'The older authorization expired.'))
    await expect(execution).rejects.toMatchObject({ code: 'cancelled' })
    expect(broker.list()[0].status).toBe('connected')
    expect(vault.read().connections[0].accessToken).toBe('fresh-reconnect')
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('marks revoked authorization for reconnect and never returns provider error text', async () => {
    vault.write(fixtureData(true))
    const broker = service({
      refresh: vi
        .fn()
        .mockRejectedValue(new ConnectionError('reconnect-required', 'Reconnect this account.')),
    })
    await expect(broker.execute(call, new AbortController().signal)).rejects.toMatchObject({
      code: 'reconnect-required',
    })
    expect(broker.list()[0].status).toBe('reconnect-required')
    expect(JSON.stringify(broker.get())).not.toContain(tokens.refreshToken)
  })
})
