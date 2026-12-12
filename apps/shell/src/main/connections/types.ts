import type {
  ConnectedAccount,
  ConnectionProvider,
  ConnectionService,
} from '../../shared/connections-api'

/** Tokens and OAuth client details are main-process-only. */
export interface OAuthClientConfig {
  provider: ConnectionProvider
  clientId: string
  tenant: string
  clientSecret?: string
}

export interface StoredConnection {
  account: ConnectedAccount
  subject: string
  client: OAuthClientConfig
  scopes: string[]
  accessToken: string
  refreshToken?: string
  expiresAt: number
}

export interface ConnectionData {
  version: 1
  clients: Partial<Record<ConnectionProvider, OAuthClientConfig>>
  connections: StoredConnection[]
}

export interface ConnectionBinary {
  kind: 'binary'
  name: string
  mimeType: string
  bytes: Uint8Array
  sourceUrl?: string
}

export type ConnectionOperation =
  | 'mail.search'
  | 'mail.read'
  | 'mail.attachment'
  | 'mail.draft'
  | 'mail.send'
  | 'drive.search'
  | 'drive.read'
  | 'drive.upload'
  | 'teams.chats'
  | 'teams.teams'
  | 'teams.channels'
  | 'teams.messages'
  | 'teams.send'

export interface ConnectionCall {
  accountId: string
  service: ConnectionService
  operation: ConnectionOperation
  args: Record<string, unknown>
}

/** Provider adapters receive this scoped transport, never stored OAuth credentials. */
export interface ConnectionTransport {
  /** Binds continuation tokens to one account and service without exposing credentials. */
  readonly contextId?: string
  json(path: string, init?: RequestInit): Promise<unknown>
  binary(path: string, init?: RequestInit): Promise<Uint8Array>
}

/** Small broker contract for the agent integration, with main-process ownership. */
export interface AgentConnections {
  list(): ConnectedAccount[]
  execute(call: ConnectionCall, signal: AbortSignal): Promise<unknown | ConnectionBinary>
}
