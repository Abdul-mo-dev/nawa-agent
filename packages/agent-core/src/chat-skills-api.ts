import type { AttachedSkill } from './attached-skills'
import type { SkillRequirements } from './skill-requirements'
export interface ChatSkillSummary {
  id: string
  name: string
  description: string
  relevant: boolean
  requirements?: SkillRequirements
}
export interface ChatSkillRemoval {
  /** Opaque app-owned restore receipt; never a filesystem path. */
  receipt: string
  skill: ChatSkillSummary
  deletedAt: number
  expiresAt: number
}
export interface ChatSkillsApi {
  available(): Promise<boolean>
  list(): Promise<ChatSkillSummary[]>
  import(kind: 'file' | 'folder'): Promise<ChatSkillSummary | null>
  remove(id: string): Promise<ChatSkillRemoval | void>
  /** Optional for older renderer bridges; management only offers deletion with recovery. */
  deleted?(): Promise<ChatSkillRemoval[]>
  restore?(receipt: string): Promise<ChatSkillSummary>
  resolve(ids: readonly string[]): Promise<AttachedSkill[]>
}
export const CHAT_SKILLS_CHANNELS = {
  available: 'chat-skills:available',
  list: 'chat-skills:list',
  import: 'chat-skills:import',
  remove: 'chat-skills:remove',
  deleted: 'chat-skills:deleted',
  restore: 'chat-skills:restore',
  resolve: 'chat-skills:resolve',
} as const

/** Structural Electron adapter also works with the browser's restricted IPC bridge. */
export function exposeChatSkills(
  bridge: { exposeInMainWorld(name: string, value: unknown): void },
  ipc: { invoke(channel: string, ...args: any[]): Promise<any> },
): void {
  const api: ChatSkillsApi = {
    available: () => ipc.invoke(CHAT_SKILLS_CHANNELS.available),
    list: () => ipc.invoke(CHAT_SKILLS_CHANNELS.list),
    import: (kind) => ipc.invoke(CHAT_SKILLS_CHANNELS.import, kind),
    remove: (id) => ipc.invoke(CHAT_SKILLS_CHANNELS.remove, id),
    deleted: () => ipc.invoke(CHAT_SKILLS_CHANNELS.deleted),
    restore: (receipt) => ipc.invoke(CHAT_SKILLS_CHANNELS.restore, receipt),
    resolve: (ids) => ipc.invoke(CHAT_SKILLS_CHANNELS.resolve, ids),
  }
  bridge.exposeInMainWorld('nawaChatSkills', api)
}
declare global {
  interface Window {
    nawaChatSkills?: ChatSkillsApi
  }
}
