export type ConnectionErrorCode =
  | 'setup-required'
  | 'storage-unavailable'
  | 'not-connected'
  | 'permission-denied'
  | 'reconnect-required'
  | 'cancelled'
  | 'rate-limited'
  | 'request-failed'
  | 'invalid-request'
  | 'too-large'
  | 'unsupported'

/** Only static, credential-free messages belong in this error type. Never include an upstream body. */
export class ConnectionError extends Error {
  constructor(
    readonly code: ConnectionErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'ConnectionError'
  }
}

export function safeConnectionError(error: unknown): ConnectionError {
  if (error instanceof ConnectionError) return error
  return new ConnectionError(
    'request-failed',
    'The connected service request failed. Check the account in Settings → Connections and try again.',
  )
}
