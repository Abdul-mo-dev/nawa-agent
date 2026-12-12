import type { ConnectionService } from '../../shared/connections-api'
import type { ConnectionTransport } from './types'
import { ConnectionError } from './errors'

export type ConnectionFetch = typeof globalThis.fetch
export const MAX_CONNECTION_FILE_BYTES = 25 * 1024 * 1024
const MAX_JSON_BYTES = 36 * 1024 * 1024

export async function responseBytes(response: Response, maximum: number): Promise<Uint8Array> {
  const length = Number(response.headers.get('content-length'))
  if (length > maximum) {
    await response.body?.cancel()
    throw new ConnectionError(
      'too-large',
      'This connected file or response exceeds the supported size limit.',
    )
  }
  if (!response.body) return new Uint8Array()
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > maximum) {
        await reader.cancel()
        throw new ConnectionError(
          'too-large',
          'This connected file or response exceeds the supported size limit.',
        )
      }
      chunks.push(chunk.value)
    }
    return Buffer.concat(chunks)
  } finally {
    reader.releaseLock()
  }
}

export async function responseJson(response: Response, maximum = MAX_JSON_BYTES): Promise<unknown> {
  const bytes = await responseBytes(response, maximum)
  if (!bytes.byteLength) return null
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new ConnectionError(
      'request-failed',
      'The connected service returned an unreadable response.',
    )
  }
}

function requestUrl(service: ConnectionService, path: string): URL {
  if (
    typeof path !== 'string' ||
    path.length > 32_768 ||
    !path.startsWith('/') ||
    path.startsWith('//') ||
    /[\\#\r\n\0]/.test(path)
  )
    throw new ConnectionError('invalid-request', 'Use a supported connected-service resource.')
  const base =
    service === 'gmail'
      ? 'https://gmail.googleapis.com/gmail/v1'
      : service === 'google-drive'
        ? 'https://www.googleapis.com/drive/v3'
        : 'https://graph.microsoft.com/v1.0'
  const upload = service === 'google-drive' && /^\/upload\/drive\/v3\/files(?:[/?]|$)/.test(path)
  const url = new URL(upload ? 'https://www.googleapis.com' + path : base + path)
  const contained = upload
    ? /^\/upload\/drive\/v3\/files(?:\/[^/]+)?$/.test(url.pathname)
    : url.pathname.startsWith(new URL(base).pathname + '/')
  if (url.origin !== new URL(base).origin || !contained || url.username || url.password)
    throw new ConnectionError(
      'invalid-request',
      'The connected-service resource is outside the supported API.',
    )
  return url
}

function safeDownloadUrl(value: string, previous: URL): URL {
  const url = new URL(value, previous)
  const suffixes = [
    'sharepoint.com',
    'sharepoint-df.com',
    '1drv.com',
    'onedrive.com',
    'storage.live.com',
  ]
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (url.port && url.port !== '443') ||
    !suffixes.some((host) => url.hostname === host || url.hostname.endsWith('.' + host)) ||
    url.href.length > 32_768
  )
    throw new ConnectionError(
      'request-failed',
      'The drive returned an unsupported download location.',
    )
  return url
}

async function httpFailure(response: Response, writing: boolean): Promise<never> {
  const status = response.status
  const retry = Math.min(3600, Math.max(0, Number(response.headers.get('retry-after')) || 0))
  // Provider response bodies may echo identifiers or credentials. Never forward them to the UI/model.
  await response.body?.cancel()
  if (status === 401)
    throw new ConnectionError(
      'reconnect-required',
      'This account needs to be reconnected in Settings → Connections.',
    )
  if (status === 403)
    throw new ConnectionError(
      'permission-denied',
      'This account does not have permission for this operation. Check its selected access and any organization administrator consent.',
    )
  if (status === 404)
    throw new ConnectionError(
      'request-failed',
      'The requested message or file was not found or is no longer accessible to this account.',
    )
  if (status === 429)
    throw new ConnectionError(
      'rate-limited',
      retry
        ? `The service is rate limited. Try again after ${Math.ceil(retry)} seconds.`
        : 'The service is rate limited. Wait before trying again.',
    )
  throw new ConnectionError(
    'request-failed',
    writing
      ? 'The service did not confirm the change. Check the destination before retrying to avoid a duplicate message or file.'
      : 'The connected service could not complete the request. Try again later.',
  )
}

/** Bearer credentials are sent only to the fixed API origin, never to a download redirect. */
export function connectionTransport(
  service: ConnectionService,
  accessToken: (forceRefresh: boolean) => Promise<string>,
  signal: AbortSignal,
  fetcher: ConnectionFetch = globalThis.fetch,
  contextId?: string,
): ConnectionTransport {
  const request = async (
    path: string,
    init: RequestInit = {},
    binary = false,
  ): Promise<Response> => {
    const url = requestUrl(service, path)
    const method = (init.method ?? 'GET').toUpperCase()
    if (!['GET', 'POST', 'PATCH', 'PUT'].includes(method))
      throw new ConnectionError('invalid-request', 'This request method is not supported.')
    const writing = method !== 'GET'
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(60_000)])
    const headers = new Headers(init.headers)
    if (headers.has('authorization') || headers.has('cookie'))
      throw new ConnectionError('invalid-request', 'Connection credentials are managed by Nawa.')
    for (let attempt = 0; attempt < 2; attempt++) {
      requestSignal.throwIfAborted()
      headers.set('Authorization', 'Bearer ' + (await accessToken(attempt === 1)))
      let response: Response
      try {
        response = await fetcher(url, {
          ...init,
          method,
          headers,
          redirect: 'manual',
          signal: requestSignal,
        })
      } catch {
        if (signal.aborted)
          throw new ConnectionError(
            'cancelled',
            writing
              ? 'The request was stopped. Check the destination before retrying; a change may already have completed.'
              : 'Connected-service request cancelled.',
          )
        throw new ConnectionError(
          'request-failed',
          writing
            ? 'The connection ended before the change was confirmed. Check the destination before retrying.'
            : 'The connected service could not be reached. Check your network and try again.',
        )
      }
      if (response.status === 401 && attempt === 0) {
        await response.body?.cancel()
        continue
      }
      if (
        binary &&
        method === 'GET' &&
        url.hostname === 'graph.microsoft.com' &&
        /\/drive(?:s\/[^/]+)?\/.*\/content$/.test(url.pathname) &&
        [301, 302, 303, 307, 308].includes(response.status)
      ) {
        let current = url
        for (let hop = 0; hop < 4 && [301, 302, 303, 307, 308].includes(response.status); hop++) {
          const location = response.headers.get('location')
          await response.body?.cancel()
          if (!location)
            throw new ConnectionError('request-failed', 'The drive download location is missing.')
          current = safeDownloadUrl(location, current)
          try {
            response = await fetcher(current, {
              method: 'GET',
              redirect: 'manual',
              signal: requestSignal,
            })
          } catch {
            throw new ConnectionError(
              'request-failed',
              'The cloud file could not be downloaded. Try again.',
            )
          }
        }
      }
      if (!response.ok) await httpFailure(response, writing)
      return response
    }
    throw new ConnectionError('reconnect-required', 'Reconnect this account before continuing.')
  }
  return {
    contextId,
    async json(path, init) {
      const response = await request(path, init)
      try {
        return await responseJson(response)
      } catch (error) {
        if ((init?.method ?? 'GET').toUpperCase() !== 'GET')
          throw new ConnectionError(
            'request-failed',
            `The service accepted the change (HTTP ${response.status}), but Nawa could not read its receipt. Check the destination before retrying to avoid a duplicate.`,
          )
        throw error
      }
    },
    async binary(path, init) {
      return responseBytes(await request(path, init, true), MAX_CONNECTION_FILE_BYTES)
    },
  }
}
