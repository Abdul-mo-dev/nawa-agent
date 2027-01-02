export { ChatFailureNotice } from './ChatFailureNotice'
export { DiagnosticPreview } from './ChatDiagnostics'
export { supportReport, logRun, logChatFailure } from './chat-diagnostics'
export { chatError, chatFailure, chatLabel } from './chat-feedback'
export { ChatModelPicker, type ChatModelPickerProps } from './ChatModelPicker'
export { AiPanelSideButton } from './AiPanelSideButton'
export { AiPanelResizer } from './AiPanelResizer'
export { AnchoredMenu, AnchoredPopover } from './AnchoredMenu'
export { agentStatusText } from './strings-agent-status'
export { AiComposer, ChatComposerToolbar } from './AiComposer'
export { PatternArtwork } from './PatternArtwork'
export { ChatToolActivity, type ChatToolActivityItem } from './ChatToolActivity'
export { useChatScroll, type ChatScrollController } from './use-chat-scroll'
export { ChatScrollArea, JumpToLatest } from './ChatScrollArea'
export { subscribeModelSettingsRefresh } from './model-settings-refresh'
export { ChatPanelHeader, ChatNewButton } from './ChatPanelHeader'
export { DocumentTitle } from './DocumentTitle'
export { useConversationActions, useChatPins } from './conversation-actions'
export { ChatOptionsMenu } from './ChatOptionsMenu'
export { ChatContextMenu, contextLabels } from './ChatContextMenu'
export { ChatComposerMenu } from './ChatComposerMenu'
export { ChatBranchMenu } from './ChatBranchMenu'
export { ChatMessageActions, CHAT_LABELS } from './ChatMessageActions'
export { useEditorConversations } from './use-editor-conversations'
export type { EditorDraftContext, EditorDraftAttachment } from './editor-draft-context'
export {
  questionIndex,
  turnEnd,
  isFinalAnswer,
  exportConversation,
  type ConversationMessage,
} from './conversation'
export { AiQueueStrip } from './AiQueueStrip'
export { useChatRunQueue, type ChatRunQueue, type QueuedChatMessage } from './chat-run-queue'
export { AI_QUEUE_LABELS, type AiQueueStripLabels } from './strings-ai-queue'
export { AiScopeQuote, type AiScopeQuoteData } from './AiScopeQuote'
export {
  AI_CUSTOM_FONT_MAX_PX,
  AI_CUSTOM_FONT_MIN_PX,
  AI_FONT_BASE_PX,
  AI_FONT_SIZES,
  DEFAULT_AI_PANEL_PREFS,
  aiPanelFontPx,
  aiPanelPhysicalSide,
  clampAiCustomFontSize,
  isAiFontSize,
  normalizeAiPanelPrefs,
  type AiFontSize,
  type AiPanelPrefs,
  type AiPanelSide,
} from './ai-panel-prefs'
export {
  applyAiPanelPrefs,
  aiPanelInitiallyOpen,
  rememberAiPanelOpen,
  useAiPanelPrefs,
  useEditorChatOpen,
  aiPanelWidthAtPointer,
} from './ai-panel-prefs-store'
export { clampAiPanelWidth, useAiPanelWidth, type AiPanelWidth } from './use-ai-panel-width'
export {
  ColorPicker,
  THEME_COLORS,
  THEME_COLOR_SHADES,
  STANDARD_COLORS,
  type ColorPickerProps,
  type ColorPickerStrings,
  type ColorSwatch,
} from './color-picker'
export { installScreenTips } from './screentip'
export {
  installPopoverDismiss,
  useDismissablePopover,
  type PopoverDismissOptions,
} from './popover-dismiss'
export { Dropdown, type DropdownOption } from './dropdown'
export {
  FindPanel,
  type FindFocusRequest,
  type FindPanelStrings,
  type FindTarget,
} from './find-panel'
export { findInText, foldCase, isWordChar, type FindOptions } from './find-text'
export {
  useRibbonCollapse,
  RibbonCollapseButton,
  RibbonExpandButton,
  isRibbonCompactShortcut,
  isRibbonToggleShortcut,
  readRibbonCollapsed,
  readRibbonDensity,
  RIBBON_COMPACT_SHORTCUT,
  RIBBON_TOGGLE_SHORTCUT,
  type RibbonCollapse,
  type RibbonCollapseLabels,
  type RibbonDensity,
} from './ribbon-collapse'
export { AiTypingIndicator } from './AiTypingIndicator'
export { IconSend, IconStop, IconEnter, IconArrowUp, type IconProps } from './icons'
export { Markdown, type MarkdownNav, type MarkdownReference } from './Markdown'
export { FILE_NAV_SCHEME, createFileNav, fileNavHref, parseFileNavHref } from './file-nav'
export { isSymbolFontFamily } from './symbol-fonts'
export {
  BUILTIN_FONT_FAMILIES,
  fontFamiliesFor,
  partitionFontFamilies,
  systemFamiliesBesidesCandidates,
} from './font-list'
export {
  WORDART_PRESETS,
  wordArtSolidColor,
  wordArtStrokePx,
  type WordArtPreset,
} from './wordart-presets'
export {
  SHAPE_GALLERY_GROUPS,
  ShapePreview,
  shapeClipCss,
  shapePreviewBox,
  shapePreviewPath,
  type ShapeGalleryGroup,
  type ShapeGalleryShape,
} from './shape-gallery'
export {
  CropDialog,
  CutoutDialog,
  cropEdgeArrowDelta,
  cropEdgeValue,
  cropImagePng,
  DEFAULT_CUTOUT_TOLERANCE,
  nudgeCropEdge,
  CROP_EDGES,
  CROP_EDGE_STEP,
  CROP_EDGE_STEP_COARSE,
  type CropEdge,
  type CropFractions,
  type ImageDialogLabels,
} from './image-dialogs'
export { CROP_EDGE_LABELS } from './strings-crop-edges'
export { ImageViewer, type ImageViewerLabels } from './image-viewer'
export { trapTab, useModalKeys } from './modal-keys'
export {
  removeBackground,
  sampleBackgroundColors,
  type CutoutResult,
  type PixelImage,
  type RGB,
} from './cutout'
export {
  encodeAutoSaveOverride,
  isAutoSaveDefault,
  NO_AUTO_SAVE_DEFAULT,
  resolveAutoSave,
  useAutoSavePref,
  type AutoSaveDefault,
  type AutoSaveDefaultApi,
} from './auto-save-pref'
export {
  NOTCH,
  clampZoom,
  createWheelPager,
  createZoomWheelClassifier,
  notchStep,
  type ZoomWheelIntent,
} from './wheel-zoom'
export { AiModelPicker, type AiModelPickerBridge } from './AiModelPicker'
export {
  aiModelPickerGroups,
  aiModelPickerSelection,
  withAiModelSelection,
  type AiModelPickerGroup,
  type AiModelPickerSelection,
} from './ai-model-picker-options'
export { ProviderLogo } from './provider-logos'
export { useRedactLabelField } from './use-redact-label'
export {
  SourceStatusDetails,
  SourceStatusMenu,
  SOURCE_LABELS,
  sourceStateLabel,
} from './SourceStatusDetails'
export type { RedactLabelField } from './use-redact-label'

export { useChatSkills, ChatSkillsMenu, ChatSkillChips } from './chat-skills'
export type { ChatSkillsDraft } from './chat-skills'

export { prepareChatSkills, chatSkillModelRequired } from './chat-skills'

export { MindMapCard } from './MindMapCard'
export type { MindMapCardProps } from './MindMapCard'
export { rasterizeMindMapSvg } from './mind-map-export'

export { FluentIcon, type FluentIconName } from './fluent-icons'
