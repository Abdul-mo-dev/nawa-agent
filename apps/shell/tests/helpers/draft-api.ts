import type { ConversationDraft, ConversationDraftApi } from '../../src/shared/conversation-api'

/** Deterministic CAS fixture for renderer tests; backend tests exercise real SQLite. */
export function createDraftApi(initial: Record<string, string> = {}): ConversationDraftApi {
  const drafts = new Map<string, ConversationDraft>()
  const get = (id: string) => {
    let value = drafts.get(id)
    if (!value) {
      value = { id, text: initial[id] ?? '', revision: 0, updatedAt: 0, consumedRevision: null }
      drafts.set(id, value)
    }
    return structuredClone(value)
  }
  return {
    getDraft: async (id) => get(id),
    saveDraft: async (input) => {
      const current = get(input.id)
      if (current.revision !== input.revision) throw new Error('Draft changed elsewhere.')
      const next = {
        ...current,
        text: input.text,
        agent: input.agent === undefined ? current.agent : (input.agent ?? undefined),
        revision: current.revision + 1,
        updatedAt: current.updatedAt + 1,
        consumedRevision: null,
      }
      drafts.set(input.id, next)
      return structuredClone(next)
    },
    consumeDraft: async (input) => {
      const current = get(input.id)
      if (current.revision !== input.revision) return { consumed: false, draft: current }
      const next = {
        ...current,
        text: '',
        agent: undefined,
        revision: current.revision + 1,
        updatedAt: current.updatedAt + 1,
        consumedRevision: input.revision,
      }
      drafts.set(input.id, next)
      return { consumed: true, draft: structuredClone(next) }
    },
  }
}
