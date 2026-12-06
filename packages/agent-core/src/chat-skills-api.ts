import type { AttachedSkill } from './attached-skills'
import type { SkillRequirements } from './skill-requirements'
export interface ChatSkillSummary {
  id: string
  name: string
  description: string
  relevant: boolean
  requirements?: SkillRequirements
}
export interface ChatSkillsApi {
  available(): Promise<boolean>
  list(): Promise<ChatSkillSummary[]>
  import(kind: 'file' | 'folder'): Promise<ChatSkillSummary | null>
  remove(id: string): Promise<void>
  resolve(ids: readonly string[]): Promise<AttachedSkill[]>
}
export const CHAT_SKILLS_CHANNELS = {
  available: 'chat-skills:available',
  list: 'chat-skills:list',
  import: 'chat-skills:import',
  remove: 'chat-skills:remove',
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
    resolve: (ids) => ipc.invoke(CHAT_SKILLS_CHANNELS.resolve, ids),
  }
  bridge.exposeInMainWorld('nawaChatSkills', api)
}
declare global {
  interface Window {
    nawaChatSkills?: ChatSkillsApi
  }
}
