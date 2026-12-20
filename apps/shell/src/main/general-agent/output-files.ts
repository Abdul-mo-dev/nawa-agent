import { randomUUID } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import type { ChatArtifactReceipt } from '../../shared/chat-artifacts'
import { artifactPath, authorizedArtifact } from '../chat-artifacts'
import { engineWriters } from '../../shared/agent-capabilities'

export interface AgentOutputCandidate {
  reference: string
  operation: ChatArtifactReceipt['operation']
}

const creators: Record<string, string> = {
  create_docx: '.docx',
  create_xlsx: '.xlsx',
  create_pptx: '.pptx',
}

function scopedPath(cwd: string, value: unknown): string | undefined {
  try {
    return artifactPath({ base: cwd, roots: [cwd] }, value)
  } catch {
    // General Agent can perform approved work elsewhere. That does not broaden
    // the saved conversation's artifact-reading scope.
    return undefined
  }
}

/** Called only after approval, before releasing the exact write to the worker. */
export async function prepareAgentOutput(
  cwd: string,
  name: string,
  input: Record<string, unknown>,
): Promise<AgentOutputCandidate | undefined> {
  if (
    !['write', 'edit', 'record_output', ...Object.keys(creators), ...engineWriters].includes(name)
  )
    return
  let path = scopedPath(cwd, input.path)
  if (!path) return
  if (creators[name] && !extname(path)) path += creators[name]
  if (name === 'record_output') return { reference: path, operation: 'recorded' }
  let operation: ChatArtifactReceipt['operation'] = name === 'edit' ? 'modified' : 'written'
  try {
    await authorizedArtifact({ base: cwd, roots: [cwd] }, path)
    if ((await lstat(path)).isFile()) operation = 'modified'
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') operation = 'created'
  }
  return { reference: path, operation }
}

/** Only known successful tool contracts can identify a produced file. */
export function agentOutputReceipt(
  cwd: string,
  toolEntryId: string,
  tool: string,
  input: Record<string, unknown>,
  output: string,
  prepared?: AgentOutputCandidate,
): ChatArtifactReceipt | undefined {
  let candidate = prepared
  if (creators[tool]) {
    // Native create tools return the actual chosen path, including a generated
    // filename or an appended extension. Never scrape prose or arbitrary MCP JSON.
    try {
      const value: unknown = JSON.parse(output)
      const reference =
        value && typeof value === 'object' && 'path' in value
          ? scopedPath(cwd, value.path)
          : undefined
      if (!reference || extname(reference).toLowerCase() !== creators[tool]) return
      candidate = {
        reference,
        operation:
          prepared?.reference === reference
            ? prepared.operation
            : input.overwrite === true
              ? 'written'
              : 'created',
      }
    } catch {
      return
    }
  }
  if (!candidate) return
  return {
    id: randomUUID(),
    reference: candidate.reference,
    name: basename(candidate.reference),
    operation: candidate.operation,
    tool,
    toolEntryId,
    recordedAt: Date.now(),
    checks: [],
  }
}
