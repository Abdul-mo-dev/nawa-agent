/** Source metadata is not a grant to read a file. Callers must authorize every request. */
export interface SourceStatus {
  sourceId: string
  path: string
  kind: 'file' | 'directory'
  availability: 'available' | 'missing-confirmed' | 'offline' | 'access-denied' | 'unknown'
  revision: string | null
  contentHash: string | null
  checkedAt: number
  verifiedAt: number | null
  verificationBasis: 'hash' | 'metadata' | 'unavailable'
  reason?: string
  previousPaths: string[]
  metadataSignature?: string
  metadataComplete?: boolean
}

export interface SourceOperation {
  token?: string
  id: number
  kind: 'move' | 'delete'
  oldPath: string
  newPath?: string
  directory: boolean
  createdAt: number
}

export interface ArtifactStatus {
  sourceId: string
  kind: string
  generation: string
  sourceRevision: string | null
  profile: string
  state: string
  updatedAt: number
  details: Record<string, unknown>
}
