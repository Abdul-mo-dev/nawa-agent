import { createContext } from 'react'
import type { ChatArtifactScope } from '../../../../shared/chat-artifacts'
import { resourcePathKey } from '../../../../shared/resource-selection'

export interface RecordedArtifactReference {
  reference: string
  available: boolean
}

export interface RecordedResultsContextValue {
  find(scope: ChatArtifactScope, reference: string): RecordedArtifactReference | undefined
}

export const RecordedResultsContext = createContext<RecordedResultsContextValue | undefined>(
  undefined,
)

/** Presentation-only matching; file access still goes through the authorized artifact API. */
export function resultReferenceKey(reference: string, base?: string): string {
  let path = reference.replace(/\\/g, '/')
  if (!/^(?:[a-z]:\/|\/)/i.test(path) && base) path = `${base.replace(/\\/g, '/')}/${path}`
  path = path
    .split('/')
    .filter((part) => part !== '.')
    .join('/')
  return resourcePathKey(path)
}
