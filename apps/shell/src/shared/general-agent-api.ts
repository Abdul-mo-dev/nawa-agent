import type { ResourceSelection } from './resource-selection'
import type { ActivityStatus } from './directory-activity'
import type { Specialist, SpecialistDraft } from './specialist'
import type { ScheduleInput, ScheduledTask } from './task-scheduler'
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
  specialistName?: string | null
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
  checkpoint?: TaskCheckpoint
  verification?: { status: 'passed' | 'failed' | 'declined' | 'cancelled'; attempts: number }
  commandGrant?: 'granted' | 'reused'
  job?: Omit<CommandJob, 'tail' | 'command'>
  project?: string
  usage?: { requests: number; tokens: number }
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
  repeatable?: boolean
  id: string
  tool: string
  details: string
}
export interface TaskCheckpoint {
  steps: string[]
  completed: number
  note: string
  at: number
}
export interface CommandJob {
  id: string
  command: string
  startedAt: number
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'timeout'
  exitCode: number | null
  tail: string
}
export interface TaskSummary {
  chatId: string
  id: string
  title: string
  status: ActivityStatus
  cwd: string
  checkpoint?: TaskCheckpoint
  startedAt: number
}
export interface AgentHistoryPage {
  entries: AgentEntry[]
  /** Pass this opaque cursor to getHistory to load an older page. */
  before?: string
}
export interface AgentChat extends AgentChatSummary, AgentHistoryPage {
  jobs?: CommandJob[]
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
  startFileTest(
    caps: import('./agent-capabilities').AgentCapability[],
  ): Promise<import('./specialist').FileTest>
  approveFileTest(
    id: string,
    call: import('@nawa/agent-core').AgentToolCall,
  ): Promise<import('./specialist').FileTestResult>
  closeFileTest(id: string): Promise<void>
  specialists(): Promise<Specialist[]>
  saveSpecialist(draft: SpecialistDraft, id?: string): Promise<Specialist>
  deleteSpecialist(id: string): Promise<void>
  startSpecialist(id: string): Promise<AgentChat>
  schedules(): Promise<ScheduledTask[]>
  saveSchedule(input: ScheduleInput): Promise<string>
  setScheduleEnabled(id: string, enabled: boolean): Promise<void>
  deleteSchedule(id: string): Promise<void>
  runSchedule(id: string): Promise<void>
  tasks(): Promise<TaskSummary[]>
  recovery(id: string, turnId: string): Promise<AgentEntry>
  stopCommand(id: string, jobId: string): Promise<void>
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
  decide(id: string, approvalId: string, allow: boolean, repeat?: boolean): Promise<void>
  onChanged(callback: (id: string) => void): () => void
}
declare global {
  interface Window {
    nawaGeneralAgent: GeneralAgentApi
  }
}
