import { visibleAnswer } from '@nawa/agent-core'
/** Shared turn boundaries. A turn includes its question, answer segments and tool receipts. */
export interface ConversationMessage {
  skills?: readonly string[]
  role: 'user' | 'assistant'
  text: string
}

export function questionIndex(messages: readonly ConversationMessage[], index: number): number {
  if (index < 0 || index >= messages.length) return -1
  while (index >= 0 && messages[index]!.role !== 'user') index--
  return index
}

export function turnEnd(messages: readonly ConversationMessage[], index: number): number {
  const start = questionIndex(messages, index)
  if (start < 0) return -1
  const next = messages.findIndex((message, i) => i > start && message.role === 'user')
  return next < 0 ? messages.length : next
}

/** A tool-assisted reply can have several assistant segments but needs only one action row. */
export function isFinalAnswer<T extends ConversationMessage>(
  messages: readonly T[],
  index: number,
  hasContent: (message: T) => boolean = (message) => !!message.text.trim(),
): boolean {
  const message = messages[index]
  if (!message || message.role !== 'assistant' || !hasContent(message)) return false
  for (let next = index + 1; next < messages.length; next++) {
    const following = messages[next]!
    if (following.role === 'user') break
    if (hasContent(following)) return false
  }
  return true
}

/** Construct a fresh export. Spreading a message can expose hidden activity and draft state. */
export function transcriptMessages(messages: readonly ConversationMessage[]) {
  return messages.flatMap((message) => {
    const row = message as ConversationMessage & {
      isError?: boolean
      error?: boolean | string
      citations?: { path: string; locator: string }[]
    }
    const text = row.role === 'assistant' ? visibleAnswer(row.text) : row.text
    if (
      !['user', 'assistant'].includes(row.role) ||
      !text.trim() ||
      (row.role === 'assistant' && (row.isError || row.error === true))
    )
      return []
    const sources = Array.isArray(row.citations)
      ? row.citations.flatMap((source) =>
          typeof source.path === 'string' && typeof source.locator === 'string'
            ? [{ file: source.path.split(/[\\/]/).pop(), locator: source.locator }]
            : [],
        )
      : []
    return [{ role: row.role, text, ...(sources.length ? { sources } : {}) }]
  })
}

/** Downloads use the same path in every panel; text is never interpolated into HTML. */
export function exportConversation(
  title: string,
  messages: readonly ConversationMessage[],
  format: 'md' | 'json' | 'archive',
  details?: unknown,
): void {
  const transcript = transcriptMessages(messages)
  const value =
    format !== 'md'
      ? JSON.stringify(
          { title, messages: transcript, ...(format === 'archive' ? { details } : {}) },
          null,
          2,
        )
      : `# ${title}\n\n${transcript.map((message) => `## ${message.role === 'user' ? 'You' : 'Assistant'}\n\n${message.text}${message.sources?.map((s) => `\n\n- ${s.file} · ${s.locator}`).join('') ?? ''}`).join('\n\n')}\n`
  const url = URL.createObjectURL(
    new Blob([value], {
      type: format !== 'md' ? 'application/json' : 'text/markdown;charset=utf-8',
    }),
  )
  const link = document.createElement('a')
  link.href = url
  const filename = Array.from(title, (character) =>
    character.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(character) ? '_' : character,
  ).join('')
  link.download = `${filename.slice(0, 100) || 'conversation'}.${format === 'archive' ? 'archive.json' : format}`
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
