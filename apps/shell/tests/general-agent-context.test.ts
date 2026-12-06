import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, writeFile, rm, link, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ChatSkillsStore } from '../src/main/chat-skills-store'
import {
  prepareGeneralAgentContext,
  type ContextDependencies,
} from '../src/main/general-agent/task-context'
import { decodeAgentTaskOptions } from '../src/shared/general-agent-context'
import type { PiModel } from '../src/main/general-agent/pi'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const model: PiModel = {
  id: 'local-model',
  name: 'Local model',
  api: 'openai-completions',
  baseUrl: 'http://localhost/v1',
  apiKey: 'private-model-key',
  reasoning: { protocol: 'openai-effort', level: 'medium', supportedLevels: ['off', 'medium'] },
}
const empty: ContextDependencies = { skills: async () => [], connections: async () => [] }
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'nawa-agent-context-'))
  roots.push(root)
  const cwd = join(root, 'project')
  await mkdir(cwd)
  return { root, cwd }
}

it('strictly decodes task choices and detaches selected IDs from mutable renderer input', () => {
  expect(decodeAgentTaskOptions(undefined)).toEqual({
    reasoning: 'default',
    skillIds: [],
    projectInstructions: true,
    approvalMode: 'ask',
  })
  const ids = ['Research']
  const decoded = decodeAgentTaskOptions({
    reasoning: 'medium',
    skillIds: ids,
    projectInstructions: false,
    approvalMode: 'scoped-read',
  })
  ids.push('Changed')
  expect(decoded.skillIds).toEqual(['Research'])
  expect(Object.isFrozen(decoded.skillIds)).toBe(true)
  for (const value of [
    null,
    [],
    true,
    { unknown: true },
    { reasoning: 'automatic' },
    { reasoning: new String('high') },
    { skillIds: ['a', 'a'] },
    { skillIds: ['../a'] },
    { skillIds: ['a', 'b', 'c', 'd', 'e'] },
    { skillIds: [{ id: 'a' }] },
    { projectInstructions: 'yes' },
    { approvalMode: 'allow-all' },
    { skills: [{ body: 'injected' }] },
  ])
    expect(() => decodeAgentTaskOptions(value)).toThrow()
})

it('captures imported skills and project instructions once, with hashes and safe display metadata', async () => {
  const { root, cwd } = await fixture()
  const store = new ChatSkillsStore(join(root, 'profile'))
  const source = join(root, 'research.md')
  const markdown =
    '---\nname: Research\ndescription: Research and verify sources\n---\nUse original sources.\n'
  await writeFile(source, markdown)
  const imported = await store.importMarkdown(source)
  await writeFile(join(cwd, 'AGENTS.md'), 'Run the project checks.')
  const connections = ['docs', 'browser', 'docs']
  const context = await prepareGeneralAgentContext(
    {
      cwd,
      model,
      profileId: 'saved-local',
      options: { skillIds: [imported.id], reasoning: 'medium' },
    },
    {
      skills: (ids) => store.snapshots(ids),
      connections: async () => connections,
    },
  )
  expect(context.snapshot).toMatchObject({
    version: 1,
    cwd,
    model: { profileId: 'saved-local', id: model.id, name: model.name },
    reasoning: { requested: 'medium', effective: 'medium', protocol: 'openai-effort' },
    skills: [{ id: imported.id, name: 'Research', sha256: hash('Use original sources.\n') }],
    instructions: [
      { path: join(cwd, 'AGENTS.md'), scope: cwd, sha256: hash('Run the project checks.') },
    ],
    connections: ['docs', 'browser'],
    approvalMode: 'ask',
  })
  const displayed = JSON.stringify(context.snapshot)
  expect(displayed).not.toContain('private-model-key')
  expect(displayed).not.toContain(model.baseUrl)
  expect(displayed).not.toContain('Use original sources.')
  expect(displayed).not.toContain('Run the project checks.')
  await writeFile(join(cwd, 'AGENTS.md'), 'Changed project instructions.')
  await writeFile(
    join(store.root, imported.id, 'SKILL.md'),
    markdown.replace('Use original sources.', 'Changed skill.'),
  )
  connections.push('later-connection')
  expect(context.skills[0]?.body).toBe('Use original sources.\n')
  expect(context.instructions[0]?.content).toBe('Run the project checks.')
  expect(context.snapshot.connections).toEqual(['docs', 'browser'])
  const next = await prepareGeneralAgentContext(
    { cwd, model, profileId: 'saved-local', options: { skillIds: [imported.id] } },
    {
      skills: (ids) => store.snapshots(ids),
      connections: async () => connections,
    },
  )
  expect(next.snapshot.skills[0]?.sha256).not.toBe(context.snapshot.skills[0]?.sha256)
  expect(next.snapshot.instructions[0]?.sha256).not.toBe(context.snapshot.instructions[0]?.sha256)
  expect(next.snapshot.taskId).not.toBe(context.snapshot.taskId)
})

it('loads root and selected ancestor instructions in scope order with AGENTS taking precedence over CLAUDE', async () => {
  const { root, cwd } = await fixture()
  const child = join(cwd, 'src'),
    nested = join(child, 'feature'),
    sibling = join(cwd, 'unselected')
  await mkdir(nested, { recursive: true })
  await mkdir(sibling)
  await writeFile(join(root, 'AGENTS.md'), 'Outside parent must not load.')
  await writeFile(join(cwd, 'AGENTS.md'), 'Root rules')
  await writeFile(join(cwd, 'CLAUDE.md'), 'Superseded fallback')
  await writeFile(join(child, 'CLAUDE.md'), 'Child fallback rules')
  await writeFile(join(nested, 'AGENTS.md'), 'Nested rules')
  await writeFile(join(sibling, 'AGENTS.md'), 'Unselected rules')
  const context = await prepareGeneralAgentContext(
    {
      cwd,
      model,
      profileId: '',
      resources: {
        opened: cwd,
        files: [join(nested, 'file.ts'), join(root, 'outside.ts')],
        directories: [nested],
      },
    },
    empty,
  )
  expect(context.instructions.map((item) => [item.scope, item.content])).toEqual([
    [cwd, 'Root rules'],
    [child, 'Child fallback rules'],
    [nested, 'Nested rules'],
  ])
  expect(JSON.stringify(context.instructions)).not.toContain('Outside parent')
  expect(JSON.stringify(context.instructions)).not.toContain('Unselected rules')
  expect(JSON.stringify(context.instructions)).not.toContain('Superseded fallback')
})

it('supports a private chat directory without a selected workspace or inherited parent instructions', async () => {
  const { root, cwd } = await fixture()
  const privateCwd = join(root, 'private-chat')
  await mkdir(privateCwd)
  await writeFile(join(root, 'AGENTS.md'), 'Parent instructions must remain outside.')
  await writeFile(join(cwd, 'AGENTS.md'), 'An unrelated workspace.')
  const context = await prepareGeneralAgentContext(
    {
      cwd: privateCwd,
      model,
      profileId: '',
      resources: { opened: null, files: [], directories: [] },
      options: { approvalMode: 'scoped-read' },
    },
    empty,
  )
  expect(context.instructions).toEqual([])
  expect(context.snapshot.cwd).toBe(privateCwd)
  expect(context.readScope?.root).toBe(privateCwd)
})

it('does not read project files when project instructions are disabled', async () => {
  const { cwd } = await fixture()
  await writeFile(join(cwd, 'AGENTS.md'), 'x'.repeat(24_001))
  const context = await prepareGeneralAgentContext(
    { cwd, model, profileId: '', options: { projectInstructions: false } },
    empty,
  )
  expect(context.instructions).toEqual([])
  expect(context.snapshot.projectInstructions).toBe(false)
  expect(context.readScope).toBeUndefined()
})

it('rejects linked instruction files and linked directory scopes', async () => {
  const { root, cwd } = await fixture()
  const source = join(root, 'external.md')
  await writeFile(source, 'External instructions')
  await link(source, join(cwd, 'AGENTS.md'))
  await expect(prepareGeneralAgentContext({ cwd, model, profileId: '' }, empty)).rejects.toThrow()
  await rm(join(cwd, 'AGENTS.md'))
  const external = join(root, 'external')
  await mkdir(external)
  await writeFile(join(external, 'AGENTS.md'), 'Linked scope')
  const shortcut = join(cwd, 'shortcut')
  await symlink(external, shortcut, process.platform === 'win32' ? 'junction' : 'dir')
  await expect(
    prepareGeneralAgentContext(
      {
        cwd,
        model,
        profileId: '',
        resources: {
          opened: cwd,
          files: [join(shortcut, 'file.ts')],
          directories: [],
        },
      },
      empty,
    ),
  ).rejects.toThrow()
})

it('rejects oversized instructions and combined context instead of silently truncating rules', async () => {
  const { cwd } = await fixture()
  await writeFile(join(cwd, 'AGENTS.md'), 'x'.repeat(24_001))
  await expect(prepareGeneralAgentContext({ cwd, model, profileId: '' }, empty)).rejects.toThrow(
    /24,000/,
  )
  await writeFile(join(cwd, 'AGENTS.md'), 'x'.repeat(24_000))
  const nested = join(cwd, 'nested')
  await mkdir(nested)
  await writeFile(join(nested, 'AGENTS.md'), 'y'.repeat(24_000))
  await expect(
    prepareGeneralAgentContext(
      {
        cwd,
        model,
        profileId: '',
        resources: {
          opened: cwd,
          files: [],
          directories: [nested],
        },
        options: { skillIds: ['one', 'two'] },
      },
      {
        skills: async (ids) =>
          ids.map((id) => ({ id, name: id, description: '', body: 's'.repeat(32_000) })),
        connections: empty.connections,
      },
    ),
  ).rejects.toThrow(/96,000/)
})

it('rejects missing or reordered skills and invalid connection metadata', async () => {
  const { cwd } = await fixture()
  await expect(
    prepareGeneralAgentContext(
      { cwd, model, profileId: '', options: { skillIds: ['one'] } },
      empty,
    ),
  ).rejects.toThrow(/selected skills changed/)
  await expect(
    prepareGeneralAgentContext(
      { cwd, model, profileId: '', options: { skillIds: ['one', 'two'] } },
      {
        skills: async () =>
          ['two', 'one'].map((id) => ({ id, name: id, description: '', body: 'Rules' })),
        connections: empty.connections,
      },
    ),
  ).rejects.toThrow(/selected skills changed/)
  await expect(
    prepareGeneralAgentContext(
      { cwd, model, profileId: '' },
      {
        skills: empty.skills,
        connections: async () => ['x'.repeat(201)],
      },
    ),
  ).rejects.toThrow(/connection names/)
})

it('captures declared skill requirements and missing capabilities without granting tools or blocking the task', async () => {
  const { root, cwd } = await fixture()
  const store = new ChatSkillsStore(join(root, 'profile'))
  const source = join(root, 'report.md')
  await writeFile(
    source,
    '---\nname: Report\ndescription: Prepare a research report\nnawa-required-tools: web_search, write, imaginary_tool\nnawa-required-mcp: documents, browser\n---\nCite original sources.\n',
  )
  const imported = await store.importMarkdown(source)
  expect(imported.requirements).toEqual({
    tools: ['web_search', 'write', 'imaginary_tool'],
    mcp: ['documents', 'browser'],
  })
  expect((await store.list())[0]?.requirements).toEqual(imported.requirements)
  const availableTools = ['read', 'web_search']
  const context = await prepareGeneralAgentContext(
    {
      cwd,
      model,
      profileId: '',
      options: { skillIds: [imported.id] },
      availableTools,
    },
    { skills: (ids) => store.snapshots(ids), connections: async () => ['documents'] },
  )
  const availability = {
    tools: [
      { name: 'web_search', available: true },
      { name: 'write', available: false },
      { name: 'imaginary_tool', available: false },
    ],
    mcp: [
      { name: 'documents', available: true },
      { name: 'browser', available: false },
    ],
  }
  expect(context.skills[0]?.availability).toEqual(availability)
  expect(context.snapshot.skills[0]).toMatchObject({
    requirements: imported.requirements,
    availability,
    sha256: hash('Cite original sources.\n'),
  })
  expect(context.skills[0]?.body).toBe('Cite original sources.\n')
  expect(context.readScope).toBeUndefined()
  expect(context.snapshot.approvalMode).toBe('ask')
  availableTools.push('write', 'imaginary_tool')
  expect(context.snapshot.skills[0]?.availability?.tools[1]?.available).toBe(false)
  const unknown = await prepareGeneralAgentContext(
    { cwd, model, profileId: '', options: { skillIds: [imported.id] } },
    {
      skills: (ids) => store.snapshots(ids),
      connections: async () => [],
    },
  )
  expect(unknown.snapshot.skills[0]?.availability?.tools.every((item) => !item.available)).toBe(
    true,
  )
})

it('rejects malformed capability declarations before installing a skill', async () => {
  const { root } = await fixture()
  const store = new ChatSkillsStore(join(root, 'profile'))
  const source = join(root, 'bad.md')
  await writeFile(
    source,
    '---\nname: Invalid\ndescription: Invalid capability declaration\nnawa-required-tools: ../read\n---\nBody\n',
  )
  await expect(store.importMarkdown(source)).rejects.toThrow(/nawa-required-tools/)
  expect(await store.list()).toEqual([])
})
