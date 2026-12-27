import type {
  ConnectionAccess,
  ConnectionProvider,
  ConnectionService,
} from '../../shared/connections-api'
import type { ConnectionCall, OAuthClientConfig } from './types'
import { ConnectionError } from './errors'

export const SERVICE_PROVIDER: Record<ConnectionService, ConnectionProvider> = {
  gmail: 'google',
  'google-drive': 'google',
  outlook: 'microsoft',
  onedrive: 'microsoft',
  teams: 'microsoft',
}
const GOOGLE = 'https://www.googleapis.com/auth/'
const SCOPES: Record<ConnectionService, { read: string[]; write: string[] }> = {
  gmail: {
    read: [GOOGLE + 'gmail.readonly'],
    write: [GOOGLE + 'gmail.readonly', GOOGLE + 'gmail.compose'],
  },
  'google-drive': { read: [GOOGLE + 'drive.readonly'], write: [GOOGLE + 'drive'] },
  outlook: { read: ['Mail.Read'], write: ['Mail.ReadWrite', 'Mail.Send'] },
  onedrive: { read: ['Files.Read'], write: ['Files.ReadWrite'] },
  teams: {
    read: ['Chat.Read', 'Team.ReadBasic.All', 'Channel.ReadBasic.All', 'ChannelMessage.Read.All'],
    write: [
      'Chat.Read',
      'Team.ReadBasic.All',
      'Channel.ReadBasic.All',
      'ChannelMessage.Read.All',
      'ChatMessage.Send',
      'ChannelMessage.Send',
    ],
  },
}
export const WRITE_OPERATIONS = new Set(['mail.draft', 'mail.send', 'drive.upload', 'teams.send'])

export function providerValue(value: unknown): ConnectionProvider {
  if (value !== 'google' && value !== 'microsoft')
    throw new ConnectionError('invalid-request', 'Choose Google or Microsoft.')
  return value
}

export function objectValue(value: unknown, allowed: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    throw new ConnectionError('invalid-request', 'Invalid connection request.')
  return value as Record<string, unknown>
}

export function parseAccess(value: unknown, provider: ConnectionProvider): ConnectionAccess[] {
  if (!Array.isArray(value) || !value.length || value.length > 3)
    throw new ConnectionError('invalid-request', 'Choose at least one service.')
  const seen = new Set<string>()
  return value.map((entry) => {
    const item = objectValue(entry, ['service', 'access'])
    const service = item.service as ConnectionService
    if (
      !Object.hasOwn(SERVICE_PROVIDER, service) ||
      SERVICE_PROVIDER[service] !== provider ||
      seen.has(service)
    )
      throw new ConnectionError(
        'invalid-request',
        'Choose distinct services belonging to this account provider.',
      )
    if (item.access !== 'read' && item.access !== 'read-write')
      throw new ConnectionError('invalid-request', 'Choose read or read-write access.')
    seen.add(service)
    return { service, access: item.access }
  })
}

export function normalizeScope(scope: string): string {
  return scope.replace(/^https:\/\/graph\.microsoft\.com\//i, '').toLowerCase()
}

export function requestedScopes(
  provider: ConnectionProvider,
  services: ConnectionAccess[],
): string[] {
  return [
    ...new Set([
      ...(provider === 'google'
        ? ['openid', 'email', 'profile']
        : ['openid', 'profile', 'offline_access', 'User.Read']),
      ...services.flatMap(
        (item) => SCOPES[item.service][item.access === 'read' ? 'read' : 'write'],
      ),
    ]),
  ]
}

/** Honor partial consent. A selected write capability is never inferred from the UI choice alone. */
export function grantedAccess(requested: ConnectionAccess[], scopes: string[]): ConnectionAccess[] {
  const granted = new Set(scopes.map(normalizeScope))
  const has = (items: string[]) => items.every((item) => granted.has(normalizeScope(item)))
  return requested.flatMap((item) => {
    const config = SCOPES[item.service]
    if (item.access === 'read-write' && has(config.write)) return [item]
    if (
      has(config.read) ||
      (item.service === 'google-drive' && has([GOOGLE + 'drive'])) ||
      (item.service === 'outlook' && has(['Mail.ReadWrite'])) ||
      (item.service === 'onedrive' && has(['Files.ReadWrite']))
    )
      return [{ service: item.service, access: 'read' as const }]
    return []
  })
}

export function matchesService(operation: string, service: ConnectionService): boolean {
  switch (operation?.split('.')[0]) {
    case 'mail':
      return service === 'gmail' || service === 'outlook'
    case 'drive':
      return service === 'google-drive' || service === 'onedrive'
    case 'teams':
      return service === 'teams'
    default:
      return false
  }
}

export function assertOperation(call: ConnectionCall, provider: ConnectionProvider): void {
  if (!call || typeof call !== 'object' || SERVICE_PROVIDER[call.service] !== provider)
    throw new ConnectionError(
      'permission-denied',
      'This service is not available on the selected account.',
    )
  if (!matchesService(call.operation, call.service))
    throw new ConnectionError(
      'invalid-request',
      'This operation does not belong to the selected service.',
    )
  const supported = new Set([
    'mail.search',
    'mail.read',
    'mail.attachment',
    'mail.draft',
    'mail.send',
    'drive.search',
    'drive.read',
    'drive.upload',
    'teams.chats',
    'teams.teams',
    'teams.channels',
    'teams.messages',
    'teams.send',
  ])
  if (!supported.has(call.operation))
    throw new ConnectionError('invalid-request', 'Unknown connection operation.')
}

export function validateClient(input: OAuthClientConfig): OAuthClientConfig {
  const provider = providerValue(input.provider)
  const clientId = input.clientId.trim()
  if (!clientId || clientId.length > 256 || /[\s\p{Cc}]/u.test(clientId))
    throw new ConnectionError('invalid-request', 'Enter a valid OAuth application/client ID.')
  if (
    provider === 'microsoft' &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientId)
  )
    throw new ConnectionError(
      'invalid-request',
      'Enter the Microsoft application/client ID as a UUID.',
    )
  const tenant =
    provider === 'microsoft' ? input.tenant?.trim().toLowerCase() || 'common' : 'common'
  if (
    provider === 'microsoft' &&
    !/^(common|organizations|consumers|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(
      tenant,
    )
  )
    throw new ConnectionError(
      'invalid-request',
      'Use common, organizations, consumers, or a Microsoft tenant UUID.',
    )
  if (
    input.clientSecret &&
    (provider !== 'google' ||
      input.clientSecret.length > 1024 ||
      /[\r\n\0]/.test(input.clientSecret))
  )
    throw new ConnectionError('invalid-request', 'Invalid Google Desktop client credential.')
  return {
    provider,
    clientId,
    tenant,
    ...(provider === 'google' && input.clientSecret ? { clientSecret: input.clientSecret } : {}),
  }
}
