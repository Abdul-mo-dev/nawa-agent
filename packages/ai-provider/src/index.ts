// Modified for Nawa: remove hosted-service integrations.
export {
  applyChatModel,
  chatModelLabel,
  normalizeChatModels,
  validateChatModels,
  setRendererChatModel,
  getRendererChatModel,
  getRendererReasoning,
  rememberChatModels,
  resolveRendererChatSettings,
  chatModelSessionKey,
} from './chat-models'
export { REDACTED_AI_KEY, redactAiSettings, restoreRedactedAiKeys } from './credentials'
export type { AiChatModel } from './chat-models'
export {
  agentPolicyOf,
  modelPolicyOf,
  modelSupportsVision,
  modelCapabilityIdentity,
  canReuseModelCapabilityTest,
  normalizeGeneralAgentTest,
} from './model-policy'
export type { AiModelPolicy, AiGeneralAgentTest, AiGeneralAgentReadiness } from './types'
export {
  REASONING_LEVELS,
  REASONING_PROTOCOLS,
  isReasoningSelection,
  normalizeReasoningPolicy,
  reasoningLevelsFor,
  reasoningPolicyFor,
  reasoningProtocolsFor,
  reasoningSelectionsFor,
  resolveModelReasoning,
} from './reasoning-policy'
export type {
  AiReasoningLevel,
  AiReasoningSelection,
  AiReasoningProtocol,
  AiReasoningPolicy,
  AiReasoningResolution,
} from './types'
export { testModelCapabilities } from './capability-test'
export type {
  AiChatRequest,
  AiChatResponse,
  AiMediaProviderConfig,
  AiMediaProviderId,
  AiMediaProviderMeta,
  AiMediaSettings,
  AiAnalysisProtocol,
  AiImageProtocol,
  AiSearchProviderId,
  AiSearchProviderMeta,
  AiSearchSettings,
  CodexModelCatalog,
  AiProviderConfig,
  AiProviderId,
  AiProviderMeta,
  AiSettings,
  AiStreamChunk,
  AiStreamRequest,
  LegacyAiSettings,
} from './types'
export {
  AI_PROVIDERS,
  DEFAULT_MAX_OUTPUT_TOKENS,
  DEFAULT_LOCAL_MAX_OUTPUT_TOKENS,
  MAX_MAX_OUTPUT_TOKENS,
  MIN_MAX_OUTPUT_TOKENS,
  activeProvider,
  clampMaxOutputTokens,
  defaultAiSettings,
  opencodeSessionHeaders,
  maxOutputTokensOf,
  resolveAiSettings,
} from './providers'
export { isLoopbackApiUrl, usesLocalOpenAi } from './local-endpoint'
export {
  activeCustomEndpoint,
  customEndpointLabel,
  newCustomEndpointId,
  removeCustomEndpoint,
  resolveCustomEndpoints,
  selectCustomEndpoint,
  upsertCustomEndpoint,
} from './custom-endpoints'
export {
  AI_MEDIA_PROVIDERS,
  GEMINI_MEDIA_BASE_URL,
  OPENAI_IMAGES_BASE_URL,
  activeMediaConfig,
  activeMediaProvider,
  defaultAiMediaSettings,
  getMediaProviderMeta,
  imageGenerationAvailable,
  mediaAnalysisAvailable,
  mediaConfigUsable,
  providerHasCapability,
  resolveAiMediaSettings,
  videoAnalysisAvailable,
} from './media'
export type { MediaCapability } from './media'
export {
  AI_SEARCH_PROVIDERS,
  activeSearchProvider,
  defaultAiSearchSettings,
  resolveAiSearchSettings,
} from './search-settings'
export {
  analyzeMediaWithProvider,
  generateImageWithProvider,
  sniffImageMime,
  testMediaProvider,
} from './media-protocols'
export type {
  AnalyzeMediaInput,
  ByokMediaProviderId,
  GenerateImageInput,
  MediaBlob,
} from './media-protocols'
export {
  AI_PROVIDER_ADAPTERS,
  getProviderAdapter,
  modelLacksVision,
  normalizeBaseUrl,
} from './registry'
export type {
  AiProtocol,
  ProviderAdapter,
  ProviderCapabilities,
  ResolvedEndpoint,
} from './registry'
export { sanitizeAiSettings, sanitizeCliPath, validCliPath } from './ai-settings-guard'
export { chatForProvider } from './chat'
export { setAiUserAgent, setRescueFetch } from './fetch'
export { isAiNetworkError } from './network-error'
export { isAiOverloadedError } from './overload-error'
export { parseOutputCapRejection } from './output-cap'
export { AiCreditsError, sseLines, streamForProvider } from './stream'
export type { StreamCallbacks } from './stream'
export {
  AI_CHAT_RESPONSE_TIMEOUT_MS,
  AI_CONNECT_TIMEOUT_MS,
  AI_IDLE_TIMEOUT_MS,
  AiTimeoutError,
  createStreamWatchdog,
} from './watchdog'
export type { StreamWatchdog } from './watchdog'
