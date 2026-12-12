import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConnectionVault, type ConnectionCipher } from '../src/main/connections/vault'
import {
  grantedAccess,
  parseAccess,
  requestedScopes,
  validateClient,
} from '../src/main/connections/catalog'
import {
  authorizationCallback,
  authorizationUrl,
  authorizeConnection,
  pkcePair,
  refreshAuthorization,
} from '../src/main/connections/oauth'
import { connectionTransport, MAX_CONNECTION_FILE_BYTES } from '../src/main/connections/http'
import type { ConnectionData } from '../src/main/connections/types'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})
const client = {
  provider: 'google' as const,
  clientId: 'test.apps.googleusercontent.com',
  tenant: 'common',
  clientSecret: 'desktop-test-secret',
}
function cipher(): ConnectionCipher {
  const key = randomBytes(32)
  return {
    available: () => true,
    encrypt(value) {
      const iv = randomBytes(12)
      const encrypt = createCipheriv('aes-256-gcm', key, iv)
      const bytes = Buffer.concat([encrypt.update(value, 'utf8'), encrypt.final()])
      return Buffer.concat([iv, encrypt.getAuthTag(), bytes])
    },
    decrypt(value) {
      const decrypt = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12))
      decrypt.setAuthTag(value.subarray(12, 28))
      return Buffer.concat([decrypt.update(value.subarray(28)), decrypt.final()]).toString('utf8')
    },
  }
}
function vaultFixture() {
  const directory = mkdtempSync(join(tmpdir(), 'nawa-connections-'))
  directories.push(directory)
  return new ConnectionVault(join(directory, 'accounts.enc'), cipher())
}

describe('encrypted connected-account storage', () => {
  it('encrypts provider credentials and round-trips without plaintext fields on disk', () => {
    const vault = vaultFixture()
    const value: ConnectionData = { version: 1, clients: { google: client }, connections: [] }
    vault.write(value)
    expect(vault.read()).toEqual(value)
    expect(readFileSync(vault.path).includes(Buffer.from(client.clientSecret))).toBe(false)
    expect(readFileSync(vault.path).includes(Buffer.from('clientId'))).toBe(false)
  })
  it('does not replace a damaged vault with a new empty store', () => {
    const vault = vaultFixture()
    writeFileSync(vault.path, 'corrupt ciphertext')
    expect(() => vault.write({ version: 1, clients: {}, connections: [] })).toThrow(
      /cannot be unlocked/,
    )
    expect(readFileSync(vault.path, 'utf8')).toBe('corrupt ciphertext')
  })
  it('refuses persistence without OS protected storage', () => {
    const vault = vaultFixture()
    vi.spyOn(vault.cipher, 'available').mockReturnValue(false)
    expect(() => vault.write({ version: 1, clients: {}, connections: [] })).toThrow(
      /secure storage/,
    )
  })
})

describe('service permission grants', () => {
  it('only requests the chosen service access and keeps mail writes opt-in', () => {
    expect(requestedScopes('google', [{ service: 'gmail', access: 'read' }])).toEqual([
      'openid',
      'email',
      'profile',
      'https://www.googleapis.com/auth/gmail.readonly',
    ])
    expect(requestedScopes('microsoft', [{ service: 'onedrive', access: 'read' }])).not.toContain(
      'Mail.Send',
    )
    expect(requestedScopes('microsoft', [{ service: 'teams', access: 'read' }])).not.toContain(
      'ChatMessage.Send',
    )
  })
  it('downgrades partial consent instead of assuming requested writes were granted', () => {
    expect(
      grantedAccess(
        [{ service: 'gmail', access: 'read-write' }],
        ['https://www.googleapis.com/auth/gmail.readonly'],
      ),
    ).toEqual([{ service: 'gmail', access: 'read' }])
    expect(
      grantedAccess(
        [{ service: 'outlook', access: 'read-write' }],
        ['https://graph.microsoft.com/Mail.ReadWrite'],
      ),
    ).toEqual([{ service: 'outlook', access: 'read' }])
    expect(grantedAccess([{ service: 'teams', access: 'read' }], ['Chat.Read'])).toEqual([])
  })
  it('rejects cross-provider, duplicate services, and tenant URL injection', () => {
    expect(() => parseAccess([{ service: 'outlook', access: 'read' }], 'google')).toThrow()
    expect(() =>
      parseAccess(
        [
          { service: 'gmail', access: 'read' },
          { service: 'gmail', access: 'read' },
        ],
        'google',
      ),
    ).toThrow()
    expect(() =>
      validateClient({
        provider: 'microsoft',
        clientId: '00000000-0000-0000-0000-000000000000',
        tenant: 'common/../../evil',
      }),
    ).toThrow()
  })
  it.each(['COMMON', 'CONSUMERS'])(
    'normalizes the Microsoft %s account type before enforcing Teams access',
    async (tenant) => {
      const microsoft = {
        provider: 'microsoft' as const,
        clientId: '00000000-0000-0000-0000-000000000000',
        tenant,
      }
      expect(validateClient(microsoft).tenant).toBe(tenant.toLowerCase())
      if (tenant === 'CONSUMERS') {
        const open = vi.fn()
        await expect(
          authorizeConnection(
            microsoft,
            [{ service: 'teams', access: 'read' }],
            open,
            new AbortController().signal,
          ),
        ).rejects.toMatchObject({ code: 'invalid-request' })
        expect(open).not.toHaveBeenCalled()
      }
    },
  )
})

describe('desktop OAuth boundaries', () => {
  it('uses public-client localhost OAuth and organization authority for Teams', async () => {
    const microsoft = {
      provider: 'microsoft' as const,
      clientId: '00000000-0000-0000-0000-000000000000',
      tenant: 'COMMON',
    }
    const scopes = requestedScopes('microsoft', [{ service: 'teams', access: 'read' }])
    let browser: URL | undefined
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      if (String(url) === 'https://login.microsoftonline.com/organizations/oauth2/v2.0/token') {
        const form = new URLSearchParams(String(init?.body))
        expect(form.has('client_secret')).toBe(false)
        expect(form.get('redirect_uri')).toBe(browser!.searchParams.get('redirect_uri'))
        expect(createHash('sha256').update(form.get('code_verifier')!).digest('base64url')).toBe(
          browser!.searchParams.get('code_challenge'),
        )
        return new Response(
          JSON.stringify({
            access_token: 'graph-test-access',
            refresh_token: 'graph-test-refresh',
            expires_in: 3600,
            scope: scopes.join(' '),
          }),
        )
      }
      expect(String(url)).toBe(
        'https://graph.microsoft.com/v1.0/me?$select=id,displayName,mail,userPrincipalName',
      )
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer graph-test-access')
      return new Response(
        JSON.stringify({
          id: 'verified-graph-user',
          displayName: 'Work User',
          mail: null,
          userPrincipalName: 'work@example.test',
        }),
      )
    })
    const result = await authorizeConnection(
      microsoft,
      [{ service: 'teams', access: 'read' }],
      async (url) => {
        browser = new URL(url)
        expect(browser.pathname).toBe('/organizations/oauth2/v2.0/authorize')
        const redirect = new URL(browser.searchParams.get('redirect_uri')!)
        expect(redirect.hostname).toBe('localhost')
        redirect.searchParams.set('state', browser.searchParams.get('state')!)
        redirect.searchParams.set('code', 'graph-test-code')
        expect((await fetch(redirect)).status).toBe(200)
      },
      new AbortController().signal,
      fetcher,
    )
    expect(result.client.tenant).toBe('organizations')
    expect(result.identity.email).toBe('work@example.test')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('completes a loopback code exchange with the browser request PKCE and verified account identity', async () => {
    let browser: URL | undefined
    let callbackResponse = ''
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      if (String(url) === 'https://oauth2.googleapis.com/token') {
        const form = new URLSearchParams(String(init?.body))
        expect(createHash('sha256').update(form.get('code_verifier')!).digest('base64url')).toBe(
          browser!.searchParams.get('code_challenge'),
        )
        expect(form.get('code')).toBe('test-authorization-code')
        expect(form.get('redirect_uri')).toBe(browser!.searchParams.get('redirect_uri'))
        return new Response(
          JSON.stringify({
            access_token: 'verified-access',
            refresh_token: 'verified-refresh',
            expires_in: 3600,
            scope: 'openid email profile https://www.googleapis.com/auth/gmail.readonly',
          }),
        )
      }
      expect(String(url)).toBe('https://openidconnect.googleapis.com/v1/userinfo')
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer verified-access')
      return new Response(
        JSON.stringify({
          sub: 'verified-subject',
          email: 'verified@example.test',
          name: 'Verified Account',
        }),
      )
    })
    const result = await authorizeConnection(
      client,
      [{ service: 'gmail', access: 'read' }],
      async (url) => {
        browser = new URL(url)
        const callback = new URL(browser.searchParams.get('redirect_uri')!)
        expect(callback.hostname).toBe('127.0.0.1')
        callback.searchParams.set('state', 'wrong-state')
        callback.searchParams.set('code', 'test-authorization-code')
        expect((await fetch(callback)).status).toBe(400)
        callback.searchParams.set('state', browser.searchParams.get('state')!)
        const response = await fetch(callback)
        expect(response.status).toBe(200)
        callbackResponse = await response.text()
      },
      new AbortController().signal,
      fetcher,
    )
    expect(result.identity.email).toBe('verified@example.test')
    expect(result.tokens.refreshToken).toBe('verified-refresh')
    expect(callbackResponse).not.toContain('test-authorization-code')
    expect(callbackResponse).not.toContain('verified-access')
    expect(fetcher).toHaveBeenCalledTimes(2)
    await expect(fetch(browser!.searchParams.get('redirect_uri')!)).rejects.toThrow()
  })
  it('cancels and closes its listener even when the browser launcher never settles', async () => {
    const controller = new AbortController()
    let redirect = ''
    const fetcher = vi.fn<typeof fetch>()
    await expect(
      authorizeConnection(
        client,
        [{ service: 'gmail', access: 'read' }],
        async (url) => {
          redirect = new URL(url).searchParams.get('redirect_uri')!
          controller.abort()
          return new Promise<void>(() => {})
        },
        controller.signal,
        fetcher,
      ),
    ).rejects.toMatchObject({ code: 'cancelled' })
    expect(fetcher).not.toHaveBeenCalled()
    await expect(fetch(redirect)).rejects.toThrow()
  })
  it('uses unique S256 PKCE and does not send a client secret to the browser', () => {
    const pair = pkcePair()
    expect(pair.verifier.length).toBeGreaterThanOrEqual(43)
    expect(pair.challenge).toBe(createHash('sha256').update(pair.verifier).digest('base64url'))
    expect(pkcePair().verifier).not.toBe(pair.verifier)
    const url = new URL(
      authorizationUrl(client, ['openid'], 'http://127.0.0.1:12345/', 'state-123', pair.challenge),
    )
    expect(url.origin).toBe('https://accounts.google.com')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('access_type')).toBe('offline')
    expect(url.href).not.toContain(client.clientSecret)
    expect(url.searchParams.has('include_granted_scopes')).toBe(false)
  })
  it('rejects wrong or duplicate state, duplicate codes and ambiguous provider errors', () => {
    expect(authorizationCallback('/?state=expected&code=one', 'expected')).toEqual({ code: 'one' })
    for (const url of [
      '/?state=wrong&code=one',
      '/?state=expected&state=expected&code=one',
      '/?state=expected&code=one&code=two',
      '/?state=expected&code=one&error=denied',
      '/other?state=expected&code=one',
    ])
      expect(authorizationCallback(url, 'expected')).toBeNull()
    expect(authorizationCallback('/?state=expected&error=access_denied', 'expected')).toEqual({
      error: 'denied',
    })
  })
  it('rotates refresh credentials and preserves scope when the provider omits it', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: 'new-access',
          refresh_token: 'rotated-refresh',
          expires_in: 3600,
          token_type: 'Bearer',
        }),
      ),
    )
    const result = await refreshAuthorization(
      client,
      'old-refresh',
      ['openid', 'gmail-scope'],
      new AbortController().signal,
      fetcher,
    )
    expect(result.refreshToken).toBe('rotated-refresh')
    expect(result.scopes).toEqual(['openid', 'gmail-scope'])
    expect(fetcher.mock.calls[0][1]?.redirect).toBe('error')
    expect(String(fetcher.mock.calls[0][1]?.body)).toContain('grant_type=refresh_token')
  })
  it('does not echo provider error descriptions or credential values', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: 'invalid_grant',
          error_description: 'private-refresh-value private-user',
        }),
        { status: 400 },
      ),
    )
    await expect(
      refreshAuthorization(
        client,
        'private-refresh-value',
        [],
        new AbortController().signal,
        fetcher,
      ),
    ).rejects.toMatchObject({ code: 'reconnect-required' })
    await refreshAuthorization(
      client,
      'private-refresh-value',
      [],
      new AbortController().signal,
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ error: 'invalid_grant', error_description: 'private-refresh-value' }),
            { status: 400 },
          ),
        ),
    ).catch((error) => expect(error.message).not.toContain('private-refresh-value'))
  })
})

describe('connection HTTP transport', () => {
  it('strips credentials from preauthenticated OneDrive download redirects', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://tenant.sharepoint.com/download?id=opaque' },
        }),
      )
      .mockResolvedValueOnce(new Response('file body'))
    const transport = connectionTransport(
      'onedrive',
      async () => 'test-bearer',
      new AbortController().signal,
      fetcher,
    )
    expect(Buffer.from(await transport.binary('/me/drive/items/item-id/content')).toString()).toBe(
      'file body',
    )
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).get('authorization')).toBe(
      'Bearer test-bearer',
    )
    expect(new Headers(fetcher.mock.calls[1][1]?.headers).has('authorization')).toBe(false)
    expect(new Headers(fetcher.mock.calls[1][1]?.headers).has('cookie')).toBe(false)
  })
  it.each([
    'http://tenant.sharepoint.com/download',
    'https://127.0.0.1/secrets',
    'https://sharepoint.com.evil.example/download',
    'https://tenant.sharepoint.com:8080/file',
  ])('rejects unsafe binary redirect %s', async (location) => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location } }))
    const transport = connectionTransport(
      'onedrive',
      async () => 'test-bearer',
      new AbortController().signal,
      fetcher,
    )
    await expect(transport.binary('/me/drive/items/id/content')).rejects.toMatchObject({
      code: 'request-failed',
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('refreshes once on 401 without permitting arbitrary URLs', async () => {
    const token = vi
      .fn<(force: boolean) => Promise<string>>()
      .mockImplementation(async (force) => (force ? 'new-access' : 'old-access'))
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response('{"value":[]}'))
    const transport = connectionTransport('outlook', token, new AbortController().signal, fetcher)
    expect(await transport.json('/me/messages')).toEqual({ value: [] })
    expect(token.mock.calls).toEqual([[false], [true]])
    await expect(transport.json('//attacker.example/messages')).rejects.toMatchObject({
      code: 'invalid-request',
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('does not retry ambiguous writes or expose upstream bodies', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('secret-token-echo', { status: 503 }))
    const transport = connectionTransport(
      'outlook',
      async () => 'token',
      new AbortController().signal,
      fetcher,
    )
    const result = await transport
      .json('/me/sendMail', { method: 'POST', body: '{}' })
      .catch((error) => error)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(result.message).toContain('Check the destination')
    expect(result.message).not.toContain('secret-token-echo')
  })
  it('contains normalized Drive upload routes before fetching', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const transport = connectionTransport(
      'google-drive',
      async () => 'token',
      new AbortController().signal,
      fetcher,
    )
    await expect(
      transport.json('/upload/drive/v3/files/../../../../gmail/v1/users/me/messages', {
        method: 'POST',
      }),
    ).rejects.toMatchObject({ code: 'invalid-request' })
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('preserves an acknowledged write status when its receipt cannot be read and never retries', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('not-json', { status: 201 }))
    const transport = connectionTransport(
      'outlook',
      async () => 'token',
      new AbortController().signal,
      fetcher,
    )
    await expect(
      transport.json('/me/messages', { method: 'POST', body: '{}' }),
    ).rejects.toMatchObject({
      code: 'request-failed',
      message: expect.stringContaining('accepted the change (HTTP 201)'),
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('rejects oversized downloads before parsing and maps throttling without retrying', async () => {
    const tooLarge = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('ignored', {
        headers: { 'content-length': String(MAX_CONNECTION_FILE_BYTES + 1) },
      }),
    )
    await expect(
      connectionTransport(
        'google-drive',
        async () => 'token',
        new AbortController().signal,
        tooLarge,
      ).binary('/files/id?alt=media'),
    ).rejects.toMatchObject({ code: 'too-large' })
    const limited = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 429, headers: { 'retry-after': '15' } }))
    await expect(
      connectionTransport(
        'outlook',
        async () => 'token',
        new AbortController().signal,
        limited,
      ).json('/me/messages'),
    ).rejects.toMatchObject({ code: 'rate-limited', message: expect.stringContaining('15') })
    expect(limited).toHaveBeenCalledTimes(1)
  })
})
