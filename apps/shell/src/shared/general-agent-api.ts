import type { ActivityStatus } from './directory-activity'

export const GENERAL_AGENT_CHANNEL = 'nawa:general-agent:v1'
export const GENERAL_AGENT_CHANGED = 'nawa:general-agent:changed'

export interface AgentChatSummary {
  id: string
  title: string
  cwd: string
  modelId: string
  updatedAt: number
  runState?: 'running' | 'waiting'
}
export interface AgentEntryActivity {
  status: ActivityStatus
  startedAt?: number
  finishedAt?: number
  decision?: 'approved' | 'denied' | 'cancelled'
  model?: string
  cwd?: string
  targets?: string[]
  revision?: number
}
export interface AgentEntry {
  id: string
  role: 'user' | 'assistant' | 'tool' | 'status'
  text: string
  tool?: string
  activity?: AgentEntryActivity
}
export interface AgentToolDetails {
  input?: string
  output?: string
}
export interface AgentApproval {
  id: string
  tool: string
  details: string
}
export interface AgentHistoryPage {
  entries: AgentEntry[]
  /** Pass this opaque cursor to getHistory to load an older page. */
  before?: string
}
export interface AgentChat extends AgentChatSummary, AgentHistoryPage {
  running: boolean
  approvals: AgentApproval[]
}
export interface GeneralAgentApi {
  showMcpConfig(): Promise<void>
  checkMcpConfig(): Promise<string[]>
  list(): Promise<AgentChatSummary[]>
  create(): Promise<AgentChat>
  get(id: string): Promise<AgentChat>
  getHistory(id: string, before: string): Promise<AgentHistoryPage>
  getToolDetails(id: string, entryId: string): Promise<AgentToolDetails>
  pickFolder(id: string): Promise<AgentChat>
  send(id: string, prompt: string, modelId?: string): Promise<void>
  stop(id: string): Promise<void>
  decide(id: string, approvalId: string, allow: boolean): Promise<void>
  onChanged(callback: (id: string) => void): () => void
}
declare global {
  interface Window {
    nawaGeneralAgent: GeneralAgentApi
  }
}
