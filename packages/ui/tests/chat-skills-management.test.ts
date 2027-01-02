/** @vitest-environment jsdom */
import { act, createElement, Fragment } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type {
  ChatSkillRemoval,
  ChatSkillSummary,
  ChatSkillsApi,
} from '@nawa/agent-core/chat-skills-api'
import {
  ChatSkillChips,
  ChatSkillsMenu,
  useChatSkills,
  type ChatSkillsDraft,
} from '../src/chat-skills'

const skill: ChatSkillSummary = {
  id: 'folder-style-v2',
  name: 'Plain language',
  description: 'Use clear headings.',
  relevant: true,
  requirements: { tools: ['read_file'], mcp: ['research'] },
}
let host: HTMLDivElement, root: ReturnType<typeof createRoot>, draft: ChatSkillsDraft
let entries: ChatSkillSummary[], deleted: ChatSkillRemoval[], api: ChatSkillsApi
function Harness({ managing = false }: { managing?: boolean }) {
  draft = useChatSkills('message')
  return createElement(
    Fragment,
    {},
    createElement(ChatSkillsMenu, { draft, lang: 'en', managing }),
    createElement(ChatSkillChips, {
      ids: draft.selected,
      lang: 'en',
      onRemove: (id) => draft.consume([id]),
    }),
  )
}
const button = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.getAttribute('aria-label') === label || item.textContent === label,
  )!
const click = async (label: string) => act(async () => button(label).click())
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 1
  })
  entries = [skill]
  deleted = []
  api = {
    available: async () => true,
    list: vi.fn(async () => [...entries]),
    resolve: vi.fn(async () => []),
    import: vi.fn(async () => null),
    remove: vi.fn(async (id) => {
      const found = entries.find((entry) => entry.id === id)!
      const item = { receipt: 'a'.repeat(32), skill: found, deletedAt: 1, expiresAt: 604800001 }
      entries = entries.filter((entry) => entry.id !== id)
      deleted = [item]
      return item
    }),
    deleted: vi.fn(async () => [...deleted]),
    restore: vi.fn(async () => {
      entries = [skill]
      deleted = []
      return skill
    }),
  }
  window.nawaChatSkills = api
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(Harness)))
  await click('Skills')
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  delete window.nawaChatSkills
  vi.unstubAllGlobals()
})

it('keeps the primary picker attach-only, hides technical requirements and uses readable names in detachable chips', async () => {
  expect(host.querySelector('.chat-skills-delete')).toBeNull()
  expect(host.textContent).not.toContain('read_file')
  expect(host.querySelector('.chat-skills-search')).toBeNull()
  expect(button('Manage skills')).toBeUndefined()
  expect(host.textContent).not.toContain('research')
  await act(async () => host.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click())
  expect(draft.capture()).toEqual([skill.id])
  expect(host.querySelector('.chat-skill-chip')!.textContent).toContain('Plain language')
  expect(host.querySelector('.chat-skill-chip')!.textContent).not.toContain(skill.id)
  await click('Detach skill: Plain language')
  expect(draft.capture()).toEqual([])
  expect(api.remove).not.toHaveBeenCalled()
})

it('requires a named confirmation in Manage and permits Undo without attaching the recovered skill', async () => {
  await act(async () => host.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click())
  await act(async () => root.render(createElement(Harness, { managing: true })))
  expect(host.querySelector('[role="checkbox"]')).toBeNull()
  await click('Delete skill: Plain language')
  expect(document.activeElement).toBe(button('Cancel'))
  expect(host.textContent).toContain('Delete imported skill?')
  expect(host.textContent).toContain('seven days')
  expect(api.remove).not.toHaveBeenCalled()
  await click('Cancel')
  expect(api.remove).not.toHaveBeenCalled()
  await click('Delete skill: Plain language')
  await click('Delete skill')
  expect(api.remove).toHaveBeenCalledExactlyOnceWith(skill.id)
  expect(draft.capture()).toEqual([])
  expect(host.textContent).toContain('Recently deleted')
  await click('Undo deletion: Plain language')
  expect(api.restore).toHaveBeenCalledWith('a'.repeat(32))
  expect(draft.capture()).toEqual([])
  expect(host.textContent).toContain('Skill restored')
  await act(async () => root.render(createElement(Harness, { managing: false })))
  await click('Skills')
  expect(host.querySelector('[role="checkbox"]')!.getAttribute('aria-checked')).toBe('false')
})

it('retains confirmation after a failed delete, supports retry and preserves recovery after failed Undo', async () => {
  vi.mocked(api.remove).mockRejectedValueOnce(new Error('Skill is busy'))
  await act(async () => root.render(createElement(Harness, { managing: true })))
  await click('Delete skill: Plain language')
  await click('Delete skill')
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('Skill is busy')
  expect(host.querySelector('.chat-skills-confirm')).not.toBeNull()
  await click('Retry')
  vi.mocked(api.restore!).mockRejectedValueOnce(
    new Error('A skill with this folder name is already imported.'),
  )
  await click('Undo deletion: Plain language')
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('already imported')
  expect(button('Undo deletion: Plain language')).toBeDefined()
  await click('Undo deletion: Plain language')
  expect(host.textContent).toContain('Skill restored')
})

it('keeps both native import flows in Manage and disables deletion when recovery is unsupported', async () => {
  delete api.restore
  await act(async () => root.render(createElement(Harness, { managing: true })))
  expect(button('Delete skill: Plain language').disabled).toBe(true)
  entries = []
  await click('Import skill file…')
  expect(host.textContent).toContain('Import a file or folder above')
  expect(host.textContent).not.toContain('Open Manage skills to import one')
  await click('Import skill folder…')
  expect(api.import).toHaveBeenNthCalledWith(1, 'file')
  expect(api.import).toHaveBeenNthCalledWith(2, 'folder')
  expect(api.remove).not.toHaveBeenCalled()
})
