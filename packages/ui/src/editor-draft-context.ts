import { isReasoningSelection, type AiReasoningSelection } from '@nawa/ai-provider/browser'
export interface EditorDraftAttachment {
  path: string
  name: string
  ext: string
  sizeBytes: number
}

/** References only. Draft context never stores file bytes, previews, model secrets, or tool access. */
export interface EditorDraftContext {
  version: 1
  modelId?: string | undefined
  reasoning?: AiReasoningSelection | undefined
  skills: readonly string[]
  attachments: readonly EditorDraftAttachment[]
}

export function snapshotEditorDraftContext(value: unknown): EditorDraftContext | undefined {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object') throw new Error('Invalid saved draft context.')
  const context = value as Partial<EditorDraftContext>
  if (
    context.version !== 1 ||
    (context.reasoning !== undefined && !isReasoningSelection(context.reasoning)) ||
    (context.modelId !== undefined &&
      (typeof context.modelId !== 'string' || context.modelId.length > 1024)) ||
    !Array.isArray(context.skills) ||
    context.skills.length > 4 ||
    context.skills.some((id) => typeof id !== 'string' || !id || id.length > 1024) ||
    !Array.isArray(context.attachments) ||
    context.attachments.length > 128
  )
    throw new Error('Invalid saved draft context.')
  const attachments = context.attachments.map((attachment) => {
    if (
      !attachment ||
      typeof attachment.path !== 'string' ||
      !attachment.path ||
      attachment.path.length > 32768 ||
      typeof attachment.name !== 'string' ||
      attachment.name.length > 1024 ||
      typeof attachment.ext !== 'string' ||
      attachment.ext.length > 32 ||
      !Number.isSafeInteger(attachment.sizeBytes) ||
      attachment.sizeBytes < 0
    )
      throw new Error('Invalid saved draft attachment.')
    return {
      path: attachment.path,
      name: attachment.name,
      ext: attachment.ext,
      sizeBytes: attachment.sizeBytes,
    }
  })
  return {
    version: 1,
    ...(context.modelId !== undefined ? { modelId: context.modelId } : {}),
    ...(context.reasoning ? { reasoning: context.reasoning } : {}),
    skills: [...new Set(context.skills)],
    attachments,
  }
}

export function freshEditorDraftContext(
  context: EditorDraftContext | undefined,
): EditorDraftContext | undefined {
  return context
    ? {
        version: 1,
        modelId: context.modelId,
        ...(context.reasoning ? { reasoning: context.reasoning } : {}),
        skills: [],
        attachments: [],
      }
    : undefined
}
