import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { configError } from './mcp-config'

export async function signIn(
  endpoint: unknown,
  abort: AbortSignal,
  browse: (url: string) => Promise<void>,
) {
  const url = typeof endpoint === 'string' ? URL.parse(endpoint) : null
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash)
    throw configError('Browser sign-in requires an HTTPS server.')
  const signal = AbortSignal.any([abort, AbortSignal.timeout(180000)])
  const state = randomUUID()
  let verifier = ''
  let token = ''
  let client: Awaited<ReturnType<OAuthClientProvider['clientInformation']>>
  let finish!: (code: string) => void
  const callback = new Promise<string>((resolve) => {
    finish = resolve
  })
  const listener = createServer((req, res) => {
    const request = URL.parse(req.url ?? '', 'http://127.0.0.1')
    if (
      req.method !== 'GET' ||
      request?.pathname !== '/callback' ||
      request.searchParams.get('state') !== state
    ) {
      res.writeHead(400).end()
      return
    }
    const code = request.searchParams.get('code')
    res
      .writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' })
      .end('Return to Nawa to check sign-in.')
    finish(code ?? '')
  })
  try {
    listener.listen(0, '127.0.0.1')
    await once(listener, 'listening', { signal })
    const address = listener.address()
    if (!address || typeof address === 'string') throw new Error()
    const redirectUrl = 'http://127.0.0.1:' + address.port + '/callback'
    const provider: OAuthClientProvider = {
      redirectUrl,
      clientMetadata: {
        client_name: 'Nawa',
        redirect_uris: [redirectUrl],
        grant_types: ['authorization_code'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
      state: () => state,
      clientInformation: () => client,
      saveClientInformation: (value) => {
        client = value
      },
      tokens: () => undefined,
      saveTokens: (tokens) => {
        token = tokens.access_token
      },
      saveCodeVerifier: (value) => {
        verifier = value
      },
      codeVerifier: () => verifier,
      redirectToAuthorization: async (target) => {
        if (target.protocol !== 'https:' || target.username || target.password) throw new Error()
        await browse(target.href)
      },
    }
    const options: Parameters<typeof auth>[1] = {
      serverUrl: url,
      fetchFn: (input, init) => {
        const target = new URL(input instanceof Request ? input.url : String(input))
        if (target.protocol !== 'https:') throw new Error()
        return fetch(input, { ...init, redirect: 'error', signal })
      },
    }
    signal.addEventListener('abort', () => finish(''), { once: true })
    if ((await auth(provider, options)) === 'REDIRECT') {
      const authorizationCode = await callback
      if (!authorizationCode) throw new Error()
      await auth(provider, { ...options, authorizationCode })
    }
    if (!token) throw new Error()
    return { Authorization: 'Bearer ' + token }
  } catch {
    throw configError(
      signal.aborted
        ? 'Sign-in cancelled or timed out.'
        : 'Sign-in failed. Check that the server supports OAuth dynamic client registration or supply a token.',
    )
  } finally {
    listener.close()
    listener.closeAllConnections()
  }
}
