import type { WorkbookFile } from '../shared/desktop-api'

type Comment = WorkbookFile['sheets'][number]['comments'][number]
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length <= limit

/** Keep note media and thread identity across the isolated preload boundary. */
export function parseWorksheetComment(input: unknown): Comment {
  if (
    !record(input) ||
    !Number.isInteger(input.row) ||
    (input.row as number) < 0 ||
    !Number.isInteger(input.column) ||
    (input.column as number) < 0 ||
    typeof input.author !== 'string' ||
    typeof input.text !== 'string'
  ) {
    throw new Error('Invalid worksheet comment.')
  }
  const result: Comment = {
    row: input.row as number,
    column: input.column as number,
    author: input.author,
    text: input.text,
  }
  if (input.image !== undefined) {
    if (!record(input.image) || !text(input.image.id, 255) || !input.image.id)
      throw new Error('Invalid note picture.')
    result.image = { id: input.image.id }
  }
  if (input.thread !== undefined) {
    const thread = input.thread
    const identity = (value: unknown) =>
      record(value) &&
      text(value.id, 64) &&
      text(value.personId, 64) &&
      text(value.author, 255) &&
      text(value.dT, 40) &&
      text(value.text, 32_767)
    if (
      !identity(thread) ||
      !record(thread) ||
      typeof thread.done !== 'boolean' ||
      !Array.isArray(thread.replies) ||
      thread.replies.length > 500 ||
      !thread.replies.every(identity)
    ) {
      throw new Error('Invalid comment thread.')
    }
    const root = thread as unknown as NonNullable<Comment['thread']>
    result.thread = {
      id: root.id,
      personId: root.personId,
      author: root.author,
      dT: root.dT,
      text: root.text,
      done: root.done,
      replies: root.replies.map((reply) => ({
        id: reply.id,
        personId: reply.personId,
        author: reply.author,
        dT: reply.dT,
        text: reply.text,
      })),
    }
  }
  return result
}
