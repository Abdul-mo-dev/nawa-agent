/** Public connection metadata. Stored OAuth tokens are never exposed by this interface. */
export type ConnectionProvider = 'google' | 'microsoft'
export type ConnectionService = 'gmail' | 'google-drive' | 'outlook' | 'onedrive' | 'teams'
export type ConnectionAccess = { service: ConnectionService; access: 'read' | 'read-write' }

export interface ConnectedAccount {
  id: string
  provider: ConnectionProvider
  email: string
  displayName: string
  services: ConnectionAccess[]
  status: 'connected' | 'reconnect-required'
  connectedAt: string
  updatedAt: string
  lastError?: string
}

export interface ConnectionProviderSetup {
  provider: ConnectionProvider
  clientId: string
  tenant: string
  hasClientSecret: boolean
  configured: boolean
}

export interface ConnectionsSnapshot {
  accounts: ConnectedAccount[]
  providers: ConnectionProviderSetup[]
  secureStorageAvailable: boolean
  storageError?: string
  connecting?: ConnectionProvider
}

export interface ConnectionSetupInput {
  provider: ConnectionProvider
  clientId: string
  /** Microsoft common, organizations, consumers, or a tenant UUID. */
  tenant?: string
  /** Optional Google Desktop client credential. Never returned from get(). */
  clientSecret?: string
  clearClientSecret?: boolean
}

export interface ConnectionConnectInput {
  provider: ConnectionProvider
  services: ConnectionAccess[]
  /** A reconnect must authenticate the same account. */
  accountId?: string
}

export interface ConnectionsApi {
  get(): Promise<ConnectionsSnapshot>
  configure(input: ConnectionSetupInput): Promise<ConnectionsSnapshot>
  connect(input: ConnectionConnectInput): Promise<ConnectedAccount>
  cancel(): Promise<void>
  disconnect(accountId: string): Promise<void>
  onChanged(callback: () => void): () => void
}

export const CONNECTIONS_CHANNEL = 'nawa:connections'
export const CONNECTIONS_CHANGED = 'nawa:connections:changed'

declare global {
  interface Window {
    nawaConnections?: ConnectionsApi
  }
}
