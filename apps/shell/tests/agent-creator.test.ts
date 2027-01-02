import {
  allowedTool,
  decodeCapabilities,
  defaultCapabilities,
  analysisReadTools,
} from '../src/shared/agent-capabilities'
import { COMPUTER_SPECIALIST_ID } from '../src/shared/computer-specialist'
import { it, expect } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { GeneralAgentStore } from '../src/main/general-agent/store'
import { creatorRequest, readBuilderReply } from '../src/renderer/src/general-agent/creator-chat'
import { specialistPrompt } from '../src/shared/specialist'

const role = { name: 'Writing coach', instructions: 'Use plain English.' }

it('grants selected-file search and table reads independently without authorizing writes or export', () => {
  const search = decodeCapabilities(['search', 'read'])
  const analysis = decodeCapabilities(['analysis', 'read'])
  for (const name of ['search_contents', ...analysisReadTools]) {
    expect(allowedTool(defaultCapabilities, name)).toBe(false)
    expect(allowedTool(search, name)).toBe(name === 'search_contents')
    expect(allowedTool(analysis, name)).toBe(name !== 'search_contents')
    expect(allowedTool(['search', 'analysis'], name)).toBe(false)
  }
  for (const key of ['analysis', 'search']) expect(() => decodeCapabilities([key])).toThrow()
  for (const name of [
    'prepare_data',
    'propose_table_policy',
    'export_sqlite',
    'apply_sheet_ops',
    'web_search',
  ])
    expect(allowedTool(['read', 'search', 'analysis'], name)).toBe(false)
})

it('accepts questions and complete role drafts, never executes output or applies malformed edits', () => {
  expect(readBuilderReply('{"reply":"Who is your audience?"}')).toEqual({
    reply: 'Who is your audience?',
  })
  expect(
    readBuilderReply(
      '\x60\x60\x60json\n' + JSON.stringify({ ...role, tools: ['shell'] }) + '\n\x60\x60\x60',
    ).draft,
  ).toEqual(role)
  for (const invalid of [
    'invalid',
    '{}',
    '{"name":"Missing instructions"}',
    '{"instructions":[],"name":"x"}',
  ]) {
    expect(() => readBuilderReply(invalid)).toThrow()
  }
})

it('uses the latest draft when refining and sends no tools to the preview model', () => {
  const build = creatorRequest(
    'build',
    role,
    [
      { role: 'user', text: 'Help me write' },
      { role: 'assistant', text: 'I can do that.' },
    ],
    'Make it concise',
  )
  expect(build.system).toContain(role.instructions)
  expect(build.messages).toHaveLength(3)
  const test = creatorRequest('test', role, [], 'Please edit this.')
  expect(test.system).toContain(specialistPrompt(role))
  expect(test.messages).toEqual([{ role: 'user', text: 'Please edit this.' }])
  expect(test.tools).toEqual([])
})

it('keeps specialist definitions across restarts and isolates existing chats from edits and deletion', () => {
  const directory = mkdtempSync(join(tmpdir(), 'nawa-creator-'))
  let store = new GeneralAgentStore(directory)
  try {
    expect(() => store.saveSpecialist({ ...role, instructions: ' ' })).toThrow()
    expect(() => store.saveSpecialist({ ...role, name: 'a'.repeat(81) })).toThrow()
    expect(() => store.saveSpecialist(role, 'missing')).toThrow()
    expect(() => store.saveSpecialist({ ...role, capabilities: ['unknown'] })).toThrow()
    const restricted = store.saveSpecialist({ ...role, capabilities: [] })
    const restrictedChat = store.create(restricted.id)
    expect(store.saveSpecialist(role, restricted.id).capabilities).toEqual([])
    store.deleteSpecialist(restricted.id)
    const scoped = store.saveSpecialist({
      ...role,
      capabilities: ['mcp'],
      mcpAccess: { echo: ['echo'] },
    })
    const scopedChat = store.create(scoped.id)
    expect(store.mcpAccess(scopedChat)).toEqual({ echo: ['echo'] })
    store.saveSpecialist({ ...role, mcpAccess: {} }, scoped.id)
    expect(store.mcpAccess(scopedChat)).toEqual({ echo: ['echo'] })
    expect(store.mcpAccess(store.create(scoped.id))).toEqual({})
    expect(() => store.saveSpecialist({ ...role, mcpAccess: { echo: true } })).toThrow(
      'MCP permissions',
    )
    store.deleteSpecialist(scoped.id)
    const agent = store.saveSpecialist(role)
    const chat = store.create(agent.id)
    const computer = store.create(COMPUTER_SPECIALIST_ID)
    store.close()
    store = new GeneralAgentStore(directory)
    expect(store.summary(computer).builtinRole).toBe('computer')
    expect(store.capabilities(computer)).toEqual(['mcp'])
    expect(store.specialistPrompt(computer)).toContain('Computer Use Specialist')
    expect(store.summary(chat).builtinRole).toBeNull()
    expect(store.specialists()).toEqual([agent])
    expect(store.capabilities(restrictedChat)).toEqual([])
    expect(store.capabilities(chat)).toEqual(['read', 'word', 'excel', 'slides', 'pdf'])
    expect(store.specialistPrompt(store.create())).toBeUndefined()
    const changed = store.saveSpecialist(
      { ...role, instructions: 'Use short sentences.' },
      agent.id,
    )
    const newChat = store.create(agent.id)
    store.deleteSpecialist(agent.id)
    expect(store.specialists()).toEqual([])
    expect(() => store.create(agent.id)).toThrow()
    expect(store.specialistPrompt(chat)).toBe(specialistPrompt(role))
    expect(store.specialistPrompt(newChat)).toBe(specialistPrompt(changed))
    store.delete(chat)
    store.purge(chat)
    expect(store.specialistPrompt(chat)).toBeUndefined()
  } finally {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
