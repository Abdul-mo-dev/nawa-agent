import type { ResourceSelection } from './resource-selection'
import type { ActivityStatus } from './directory-activity'
import type { AgentTaskContext, AgentTaskOptions } from './general-agent-context'
import type { AgentPolicyApproval } from './general-agent-policy'
import type { ChatArtifactReceipt } from './chat-artifacts'
import type {
  AgentActionDescriptor,
  AgentModelRetry,
  AgentTaskOutcome,
} from './general-agent-outcome'

export const GENERAL_AGENT_CHANNEL = 'nawa:general-agent:v1'
export const GENERAL_AGENT_CHANGED = 'nawa:general-agent:changed'

export interface AgentChatSummary {
  id: string
  title: string
  cwd: string
  modelId: string
  updatedAt: number
  archivedAt?: number | null
  trashedAt?: number | null
  runState?: 'running' | 'waiting' | 'saving' | 'save-failed'
}
export interface AgentHistoryQuery {
  view?: 'active' | 'archived' | 'trash'
  folder?: string | null
  query?: string
  offset?: number
  limit?: number
}
export interface AgentHistoryList {
  conversations: AgentChatSummary[]
  total: number
}
export interface AgentEntryActivity {
  status: ActivityStatus
  startedAt?: number
  finishedAt?: number
  decision?: 'approved' | 'denied' | 'cancelled'
  model?: string
  cwd?: string
  targets?: string[]
  resources?: ResourceSelection
  revision?: number
  context?: AgentTaskContext
  policyApproval?: AgentPolicyApproval
  action?: AgentActionDescriptor
  retry?: AgentModelRetry
  outcome?: AgentTaskOutcome
  /** Known local outputs only; arbitrary command text and read targets are never inferred. */
  outputs?: ChatArtifactReceipt[]
}
export interface AgentEntry {
  id: string
  role: 'user' | 'assistant' | 'tool' | 'model' | 'status'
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
  saving?: boolean
  saveError?: string
  approvals: AgentApproval[]
}
export interface AgentHistoryExport {
  chat: AgentChatSummary
  entries: Array<AgentEntry & { input?: string }>
}
export type AgentResources = Omit<ResourceSelection, 'opened'> & { readonly opened?: string | null }
export interface GeneralAgentApi {
  showMcpConfig(): Promise<void>
  checkMcpConfig(): Promise<string[]>
  list(): Promise<AgentChatSummary[]>
  query(input?: AgentHistoryQuery): Promise<AgentHistoryList>
  listFolders(input?: Pick<AgentHistoryQuery, 'view'>): Promise<string[]>
  rename(id: string, title: string): Promise<void>
  archive(id: string, archived: boolean): Promise<void>
  delete(id: string): Promise<void>
  restore(id: string): Promise<void>
  purge(id: string): Promise<void>
  export(id: string): Promise<AgentHistoryExport>
  create(): Promise<AgentChat>
  get(id: string): Promise<AgentChat>
  getHistory(id: string, before: string): Promise<AgentHistoryPage>
  getToolDetails(id: string, entryId: string): Promise<AgentToolDetails>
  pickFolder(id: string): Promise<AgentChat>
  /** Use a registered workspace folder; null restores this chat's private working folder. */
  setWorkspaceFolder(id: string, folder: string | null): Promise<AgentChat>
  send(
    id: string,
    prompt: string,
    modelId?: string,
    resources?: AgentResources,
    options?: AgentTaskOptions,
  ): Promise<void>
  stop(id: string): Promise<void>
  retrySave(id: string): Promise<void>
  decide(id: string, approvalId: string, allow: boolean): Promise<void>
  onChanged(callback: (id: string) => void): () => void
}
declare global {
  interface Window {
    nawaGeneralAgent: GeneralAgentApi
  }
}
