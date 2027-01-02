// Modified for Nawa: product branding and upgrade compatibility.
import type {
  AgentMessage,
  AgentToolCall,
  AgentToolDef,
  AgentProviderState,
} from '@nawa/agent-core'

export type AiProviderId =
  | 'codex'
  | 'anthropic'
  | 'gemini'
  | 'deepseek'
  | 'openai'
  | 'kimi'
  | 'glm'
  | 'qwen'
  | 'doubao'
  | 'mimo'
  | 'hunyuan'
  | 'ling'
  | 'spark'
  | 'longcat'
  | 'minimax'
  | 'xai'
  | 'mistral'
  | 'openrouter'
  | 'requesty'
  | 'opper'
  | 'cheaperinference'
  | 'atlascloud'
  | 'opencode-zen'
  | 'opencode-go'
  | 'custom'

export interface AiProviderConfig {
  apiKey: string
  model: string
  /** required for custom; for other direct providers it overrides the default endpoint (regional mirrors) */
  baseUrl?: string | undefined
  /** optional Codex CLI override; empty means auto-detect the current authenticated install */
  cliPath?: string | undefined
  policy?: AiModelPolicy | undefined
}

/** An explicit observation of General Agent's Pi route, independent of the provider probe. */
export interface AiGeneralAgentTest {
  version: 1
  route: 'pi'
  adapter: string
  identity: string
  /** Opaque binding to the resolved Pi route and effective request configuration. */
  configurationFingerprint?: string | undefined
  at: number
  status: 'passed' | 'failed' | 'error' | 'unsupported'
  connection: 'responded' | 'unconfirmed'
  runtime: { kind: 'managed'; fingerprint: string } | { kind: 'external' }
  reason?:
    | 'configuration'
    | 'tool-call'
    | 'tool-result'
    | 'request-failed'
    | 'timeout'
    | 'cancelled'
    | 'unsupported'
    | undefined
}

export interface AiGeneralAgentReadiness {
  status: 'untested' | 'stale' | AiGeneralAgentTest['status']
  staleReason?: 'configuration' | 'runtime' | 'expired' | undefined
  test?: AiGeneralAgentTest | undefined
}

/** Per-connection policy; saved profiles carry their own limits and capabilities. */
export interface AiModelPolicy {
  mode?: 'local' | 'cloud' | undefined
  contextTokens?: number | undefined
  outputTokens?: number | undefined
  outputField?: 'max_tokens' | 'max_completion_tokens' | undefined
  vision?: boolean | undefined
  /** Explicit endpoint capability. Omitted profiles preserve the server's reasoning default. */
  reasoning?: AiReasoningPolicy | undefined
  generalAgentTest?: AiGeneralAgentTest | undefined
  tested?:
    | {
        identity: string
        at: number
        tools: boolean
        vision?: boolean | undefined
      }
    | undefined
}

export type AiReasoningLevel = 'off' | 'low' | 'medium' | 'high'
export type AiReasoningSelection = 'default' | AiReasoningLevel
export type AiReasoningProtocol =
  | 'none'
  | 'openai-effort'
  | 'llama-cpp'
  | 'anthropic'
  | 'anthropic-adaptive'
  | 'google'
  | 'google-level'

export interface AiReasoningPolicy {
  protocol: AiReasoningProtocol
  levels: AiReasoningLevel[]
  defaultLevel: AiReasoningSelection
}

/** Non-secret, resolved configuration captured for one accepted task. */
export interface AiReasoningResolution {
  protocol: AiReasoningProtocol
  level: AiReasoningSelection
  supportedLevels: AiReasoningLevel[]
}

/** One user-hosted OpenAI-compatible server; the active one is mirrored into `providers.custom` */
export interface AiCustomEndpoint {
  id: string
  name: string
  baseUrl: string
  apiKey: string
  model: string
  /** Preserve this endpoint's local/cloud limits when switching saved servers. */
  policy?: AiModelPolicy | undefined
  /** ids the server advertised on the last `/models` probe, so the composer chip can list them offline */
  models?: string[] | undefined
}

/** Live picker data returned by Codex app-server's model/list method. */
export interface CodexModelCatalog {
  models: string[]
  defaultModel: string
}

export interface AiProviderMeta {
  id: AiProviderId
  label: string
  models: string[]
  defaultModel: string
  keyPlaceholder: string
  needsBaseUrl?: boolean
  needsCliPath?: boolean
}

/** Image generation / media analysis backends (separate from the chat provider) */
export type AiMediaProviderId =
  | 'disabled'
  | 'openai'
  | 'gemini'
  | 'doubao'
  | 'glm'
  | 'xai'
  | 'qwen'
  | 'minimax'
  | 'deepseek'
  | 'custom'

/** wire shape of the image endpoint */
export type AiImageProtocol = 'openai-images' | 'gemini' | 'dashscope' | 'minimax'
/** wire shape of the understanding endpoint */
export type AiAnalysisProtocol = 'openai-chat' | 'gemini'

export interface AiMediaProviderConfig {
  apiKey: string
  /** required for custom; for the others it overrides the official endpoint (regional mirrors) */
  baseUrl?: string | undefined
  /** image generation model (empty = the provider default) */
  imageModel: string
  /** image/video understanding model (empty = the provider default) */
  analysisModel: string
}

export interface AiMediaProviderMeta {
  id: AiMediaProviderId
  label: string
  /** one-line English blurb shown on the provider card */
  description: string
  keyPlaceholder: string
  needsBaseUrl?: boolean
  /** Empty for a disabled provider or a user-supplied custom endpoint. */
  defaultBaseUrl: string
  /** absent = the provider does not generate images */
  imageProtocol?: AiImageProtocol
  imageModels: string[]
  defaultImageModel: string
  /** absent = the provider does not analyze media */
  analysisProtocol?: AiAnalysisProtocol
  analysisModels: string[]
  defaultAnalysisModel: string
  /** the analysis model accepts video input (Gemini natively; OpenAI-compatible vendors via a video_url part) */
  videoAnalysis: boolean
}

export interface AiMediaSettings {
  /** provider behind generate_image */
  imageProvider: AiMediaProviderId
  /** provider behind analyze_media for images */
  analysisProvider: AiMediaProviderId
  /** provider behind analyze_media when the input has video/audio (only video-capable vendors qualify) */
  videoAnalysisProvider: AiMediaProviderId
  providers: Record<AiMediaProviderId, AiMediaProviderConfig>
  /** pre-catalog shape (one provider for both); migrated by resolveAiMediaSettings */
  provider?: AiMediaProviderId | undefined
}

/** web/image search backends; Parallel supports both a user key and free keyless search */
export type AiSearchProviderId =
  'auto' | 'serper' | 'serply' | 'tavily' | 'parallel' | 'exa' | 'firecrawl'

export interface AiSearchProviderMeta {
  id: AiSearchProviderId
  label: string
  keyPlaceholder: string
  /** the backend also serves image search (otherwise image search falls back to free sources) */
  imageSearch: boolean
}

export interface AiSearchSettings {
  provider: AiSearchProviderId
  providers: Record<Exclude<AiSearchProviderId, 'auto'>, { apiKey: string }>
}

export interface AiSettings {
  /** Request-only identity; main resolves the saved profile and its credential. */
  selectedChatModelId?: string | undefined
  /** Request-only effort. The main process validates it against the saved profile. */
  selectedReasoning?: AiReasoningSelection | undefined
  /** Revision of the protected settings file; saves must compare it before replacing the file. */
  settingsRevision?: string | undefined
  /** Named profiles persisted with existing settings, not in browser storage. */
  chatModels?: import('./chat-models').AiChatModel[] | undefined
  defaultChatModelId?: string | undefined
  provider: AiProviderId
  providers: Record<AiProviderId, AiProviderConfig>
  /** every saved custom endpoint; absent on files written before the list existed */
  customEndpoints?: AiCustomEndpoint[] | undefined
  /** id of the endpoint `providers.custom` mirrors */
  customEndpoint?: string | undefined
  /** Media tools require a configured provider; absent settings leave them disabled. */
  media?: AiMediaSettings | undefined
  /** Search backend; absent settings use the automatic free-source chain. */
  search?: AiSearchSettings | undefined
  /**
   * Output-token cap for ONE model turn of agent runs (default
   * DEFAULT_MAX_OUTPUT_TOKENS). Reasoning models bill their thinking against
   * this same budget, so a heavy edit turn can consume all of it and close with
   * finish_reason=length and no prose at all — raising it is the user's lever
   * (absent = the default, so pre-existing settings files keep working).
   */
  maxOutputTokens?: number | undefined
}

/** pre-provider settings shape (single OpenAI-compatible endpoint); migrated into "custom" */
export interface LegacyAiSettings {
  baseUrl?: string
  apiKey?: string
  model?: string
}

export interface AiChatRequest {
  settings: AiSettings
  system: string
  user: string
}

export interface AiChatResponse {
  ok: boolean
  content?: string
  error?: string
  capabilities?: AiModelPolicy['tested'] | undefined
}

export interface AiStreamRequest {
  requestId: string
  /** Stable renderer transport id used to retain native provider sessions. */
  sessionId?: string
  settings: AiSettings
  system: string
  messages: AgentMessage[]
  tools?: AgentToolDef[]
  maxTokens?: number
}

export interface AiStreamChunk {
  requestId: string
  /** 'ping' = wire-level keepalive so the renderer can tell a live stream from a dead one;
   * 'reasoning' = model thinking delta (text carries it), stored for interleaved-thinking echo */
  type: 'delta' | 'reasoning' | 'provider-state' | 'tool-call' | 'done' | 'error' | 'ping'
  providerState?: AgentProviderState | undefined
  text?: string
  /** complete parsed tool call (emitted once its arguments finish streaming) */
  toolCall?: AgentToolCall
  error?: string
  /** machine-readable error cause ('timeout', exhausted 'credits', 'network' connectivity failure, 'overloaded' capacity/rate limit); lets the renderer localize the message */
  errorCode?: 'timeout' | 'credits' | 'network' | 'overloaded'
  /** normalized stop reason carried on 'done' ('max_tokens' = output cut off by the token limit) */
  stopReason?: string
}
