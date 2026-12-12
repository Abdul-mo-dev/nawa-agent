import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import type { ConnectionAccess } from '../../shared/connections-api'
import type { OAuthClientConfig } from './types'
import { requestedScopes, validateClient } from './catalog'
import { ConnectionError } from './errors'
import { responseJson, type ConnectionFetch } from './http'

export interface OAuthTokens {
  accessToken: string
  refreshToken?: string
  expiresAt: number
  scopes: string[]
}
export interface OAuthIdentity {
  subject: string
  email: string
  displayName: string
}
const timeout = 180_000

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

function equalState(actual: string, expected: string): boolean {
  const left = Buffer.from(actual)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** Validate the whole callback before accepting a code or provider error. */
export function authorizationCallback(
  rawUrl: string,
  state: string,
): { code?: string; error?: string } | null {
  let url: URL
  try {
    url = new URL(rawUrl, 'http://127.0.0.1')
  } catch {
    return null
  }
  if (
    url.pathname !== '/' ||
    url.searchParams.getAll('state').length !== 1 ||
    !equalState(url.searchParams.get('state') ?? '', state)
  )
    return null
  if (url.searchParams.getAll('code').length === 1 && !url.searchParams.has('error')) {
    const code = url.searchParams.get('code')!
    return code && code.length <= 16_384 && !/[\p{Cc}]/u.test(code) ? { code } : null
  }
  if (url.searchParams.getAll('error').length === 1 && !url.searchParams.has('code'))
    return { error: 'denied' }
  return null
}

function authEndpoints(client: OAuthClientConfig) {
  return client.provider === 'google'
    ? {
        authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
        token: 'https://oauth2.googleapis.com/token',
      }
    : {
        authorize: `https://login.microsoftonline.com/${client.tenant}/oauth2/v2.0/authorize`,
        token: `https://login.microsoftonline.com/${client.tenant}/oauth2/v2.0/token`,
      }
}

export function authorizationUrl(
  client: OAuthClientConfig,
  scopes: string[],
  redirectUri: string,
  state: string,
  challenge: string,
): string {
  const url = new URL(authEndpoints(validateClient(client)).authorize)
  Object.entries({
    client_id: client.clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: scopes.join(' '),
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).forEach(([key, value]) => url.searchParams.set(key, value))
  if (client.provider === 'google') {
    url.searchParams.set('access_type', 'offline')
    // Desktop clients request the complete chosen grant, not incremental authorization.
    url.searchParams.set('prompt', 'consent select_account')
  } else {
    url.searchParams.set('response_mode', 'query')
    url.searchParams.set('prompt', 'select_account')
  }
  return url.href
}

function tokenFailure(value: unknown): ConnectionError {
  const code = value && typeof value === 'object' ? (value as { error?: unknown }).error : undefined
  if (code === 'invalid_client' || code === 'unauthorized_client')
    return new ConnectionError(
      'setup-required',
      'The OAuth application is not configured correctly. Check Provider setup in Settings → Connections.',
    )
  if (code === 'invalid_grant' || code === 'interaction_required')
    return new ConnectionError(
      'reconnect-required',
      'This account authorization expired or was revoked. Reconnect it in Settings → Connections.',
    )
  if (code === 'access_denied')
    return new ConnectionError(
      'permission-denied',
      'The account or organization did not grant the requested access.',
    )
  return new ConnectionError(
    'request-failed',
    'Sign-in could not be completed. Check the application registration and try again.',
  )
}

async function exchange(
  client: OAuthClientConfig,
  form: URLSearchParams,
  scopes: string[],
  signal: AbortSignal,
  fetcher: ConnectionFetch,
): Promise<OAuthTokens> {
  form.set('client_id', client.clientId)
  if (client.provider === 'google' && client.clientSecret)
    form.set('client_secret', client.clientSecret)
  let response: Response
  try {
    response = await fetcher(authEndpoints(client).token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    })
  } catch {
    if (signal.aborted) throw new ConnectionError('cancelled', 'Sign-in cancelled.')
    throw new ConnectionError(
      'request-failed',
      'The authorization service could not be reached. Check your network and try again.',
    )
  }
  const value = (await responseJson(response, 128 * 1024)) as Record<string, unknown> | null
  if (!response.ok) throw tokenFailure(value)
  if (
    !value ||
    typeof value.access_token !== 'string' ||
    !value.access_token ||
    value.access_token.length > 16_384 ||
    /[\p{Cc}]/u.test(value.access_token) ||
    (value.token_type && String(value.token_type).toLowerCase() !== 'bearer')
  )
    throw new ConnectionError(
      'request-failed',
      'The authorization service returned an invalid token response.',
    )
  const lifetime = Number(value.expires_in ?? 3600)
  if (!Number.isFinite(lifetime) || lifetime <= 0 || lifetime > 7 * 86_400)
    throw new ConnectionError(
      'request-failed',
      'The authorization service returned an invalid expiry.',
    )
  const refreshToken = typeof value.refresh_token === 'string' ? value.refresh_token : undefined
  if (refreshToken && (refreshToken.length > 16_384 || /[\p{Cc}]/u.test(refreshToken)))
    throw new ConnectionError(
      'request-failed',
      'The authorization service returned an invalid refresh credential.',
    )
  if (value.scope !== undefined && (typeof value.scope !== 'string' || value.scope.length > 8192))
    throw new ConnectionError(
      'request-failed',
      'The authorization service returned invalid permissions.',
    )
  return {
    accessToken: value.access_token,
    refreshToken,
    expiresAt: Date.now() + lifetime * 1000,
    scopes: typeof value.scope === 'string' ? value.scope.split(/\s+/).filter(Boolean) : scopes,
  }
}

export function refreshAuthorization(
  client: OAuthClientConfig,
  refreshToken: string,
  scopes: string[],
  signal: AbortSignal,
  fetcher: ConnectionFetch = globalThis.fetch,
): Promise<OAuthTokens> {
  const form = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken })
  if (client.provider === 'microsoft') form.set('scope', scopes.join(' '))
  return exchange(validateClient(client), form, scopes, signal, fetcher)
}

export async function accountIdentity(
  client: OAuthClientConfig,
  accessToken: string,
  signal: AbortSignal,
  fetcher: ConnectionFetch = globalThis.fetch,
): Promise<OAuthIdentity> {
  const endpoint =
    client.provider === 'google'
      ? 'https://openidconnect.googleapis.com/v1/userinfo'
      : 'https://graph.microsoft.com/v1.0/me?$select=id,displayName,mail,userPrincipalName'
  let response: Response
  try {
    response = await fetcher(endpoint, {
      headers: { Authorization: 'Bearer ' + accessToken },
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    })
  } catch {
    throw new ConnectionError(
      'request-failed',
      'The signed-in account identity could not be verified. Try signing in again.',
    )
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw new ConnectionError(
      'permission-denied',
      'The signed-in account identity could not be read. Check the required profile permission.',
    )
  }
  const value = (await responseJson(response, 64 * 1024)) as Record<string, unknown>
  const subject = client.provider === 'google' ? value?.sub : value?.id
  if (typeof subject !== 'string' || !subject || subject.length > 256 || /[\p{Cc}]/u.test(subject))
    throw new ConnectionError(
      'request-failed',
      'The service did not return a valid account identity.',
    )
  const label = (value: unknown, fallback: string) =>
    typeof value === 'string' ? value.replace(/[\p{Cc}]/gu, '').slice(0, 320) : fallback
  const email = label(value.email ?? value.mail ?? value.userPrincipalName, subject)
  return { subject, email, displayName: label(value.name ?? value.displayName, email) }
}

/** External-browser PKCE. The only HTTP listener is an ephemeral IPv4 loopback callback. */
export async function authorizeConnection(
  clientInput: OAuthClientConfig,
  services: ConnectionAccess[],
  openExternal: (url: string) => Promise<void>,
  signal: AbortSignal,
  fetcher: ConnectionFetch = globalThis.fetch,
): Promise<{ client: OAuthClientConfig; tokens: OAuthTokens; identity: OAuthIdentity }> {
  const client = validateClient(clientInput)
  if (services.some((item) => item.service === 'teams')) {
    if (client.tenant === 'consumers')
      throw new ConnectionError(
        'invalid-request',
        'Teams connections require a Microsoft work or school account.',
      )
    if (client.tenant === 'common') client.tenant = 'organizations'
  }
  const { verifier, challenge } = pkcePair()
  const state = randomBytes(32).toString('base64url')
  const scopes = requestedScopes(client.provider, services)
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(timeout)])
  lifetime.throwIfAborted()
  let accept: ((code: string) => void) | undefined
  let fail: ((error: Error) => void) | undefined
  let consumed = false
  let expectedHost = ''
  const callback = new Promise<string>((resolve, reject) => {
    accept = resolve
    fail = reject
  })
  // A cancellation/browser-launch error can arrive before the callback is awaited.
  void callback.catch(() => {})
  const reply = (response: ServerResponse, status: number, message: string) => {
    response.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
    })
    response.end('<!doctype html><title>Nawa connection</title><h1>Nawa</h1><p>' + message + '</p>')
  }
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    if (request.method !== 'GET' || request.headers.host !== expectedHost || consumed) {
      reply(response, 400, 'This sign-in request is not valid. Return to Nawa.')
      return
    }
    const parsed = authorizationCallback(request.url ?? '', state)
    if (!parsed) {
      reply(response, 400, 'This sign-in request is not valid. Return to Nawa.')
      return
    }
    consumed = true
    if (parsed.error) {
      reply(response, 200, 'Access was not granted. You can close this tab and return to Nawa.')
      fail?.(new ConnectionError('permission-denied', 'Sign-in access was not granted.'))
    } else {
      reply(response, 200, 'Sign-in response received. You can close this tab and return to Nawa.')
      accept?.(parsed.code!)
    }
  })
  server.requestTimeout = 10_000
  server.headersTimeout = 10_000
  const abort = () =>
    fail?.(
      new ConnectionError(
        'cancelled',
        signal.aborted ? 'Sign-in cancelled.' : 'Sign-in timed out. Try connecting again.',
      ),
    )
  lifetime.addEventListener('abort', abort, { once: true })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', () =>
        reject(
          new ConnectionError(
            'request-failed',
            'Nawa could not open the local sign-in callback. Check local firewall access and try again.',
          ),
        ),
      )
      server.listen(0, '127.0.0.1', () => resolve())
    })
    lifetime.throwIfAborted()
    const port = (server.address() as AddressInfo).port
    expectedHost = (client.provider === 'microsoft' ? 'localhost' : '127.0.0.1') + ':' + port
    const redirectUri = 'http://' + expectedHost + '/'
    const launch = Promise.resolve()
      .then(() => openExternal(authorizationUrl(client, scopes, redirectUri, state, challenge)))
      .catch(() => {
        throw new ConnectionError(
          'request-failed',
          'Nawa could not open your system browser. Check your default browser and try again.',
        )
      })
    // A system browser launcher can hang. Cancellation or a completed callback
    // must still release the listener without waiting for that launch promise.
    await Promise.race([launch, callback])
    const code = await callback
    lifetime.throwIfAborted()
    const tokens = await exchange(
      client,
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),
      scopes,
      lifetime,
      fetcher,
    )
    const identity = await accountIdentity(client, tokens.accessToken, lifetime, fetcher)
    lifetime.throwIfAborted()
    return { client, tokens, identity }
  } finally {
    lifetime.removeEventListener('abort', abort)
    server.closeAllConnections()
    server.close()
  }
}
