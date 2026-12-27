import { expect, it } from 'vitest'
import { parseSkillFrontmatter } from '../src/imported-skill'
import { parseSkillRequirements, skillRequirementAvailability } from '../src/skill-requirements'

it('reads bounded exact capability names from flat optional frontmatter fields', () => {
  const skill = parseSkillFrontmatter(`---
name: Research
description: Verify original sources
nawa-required-tools: "web_search, web_fetch, web_search"
nawa-required-mcp: documents, browser
---
Write the report.
`)!
  const requirements = parseSkillRequirements(skill.extra)!
  expect(requirements).toEqual({
    tools: ['web_search', 'web_fetch'],
    mcp: ['documents', 'browser'],
  })
  expect(Object.isFrozen(requirements)).toBe(true)
  expect(Object.isFrozen(requirements.tools)).toBe(true)
  expect(skill.body).toBe('Write the report.\n')
})

it('leaves existing skills valid and does not infer requirements from prose or unrelated fields', () => {
  expect(parseSkillRequirements({})).toBeUndefined()
  expect(
    parseSkillRequirements({
      tools: 'web_search',
      body: 'Use the browser and edit Office documents.',
    }),
  ).toBeUndefined()
  expect(
    parseSkillRequirements({ 'nawa-required-tools': '', 'nawa-required-mcp': '' }),
  ).toBeUndefined()
})

it('rejects malformed, wildcard, path-like, oversized and structured requirement declarations', () => {
  for (const value of [
    'web_*',
    '../read',
    'read,',
    'read\u0000',
    'x'.repeat(129),
    Array.from({ length: 17 }, (_, index) => `tool${index}`).join(','),
    ['read'],
    { tool: 'read' },
  ])
    expect(() => parseSkillRequirements({ 'nawa-required-tools': value })).toThrow(
      /nawa-required-tools/,
    )
  expect(() => parseSkillRequirements({ 'nawa-required-mcp': 'https://example.org/mcp' })).toThrow(
    /nawa-required-mcp/,
  )
  expect(() => parseSkillRequirements({ 'nawa-required-mcp': 'x'.repeat(81) })).toThrow(
    /nawa-required-mcp/,
  )
})

it('reports actual registered tools and configured servers independently with exact case-sensitive matches', () => {
  const requirements = parseSkillRequirements({
    'nawa-required-tools': 'web_search, write, browser.click',
    'nawa-required-mcp': 'documents, Browser',
  })!
  const tools = ['web_search', 'read']
  const servers = ['documents', 'browser']
  const availability = skillRequirementAvailability(requirements, tools, servers)
  expect(availability).toEqual({
    tools: [
      { name: 'web_search', available: true },
      { name: 'write', available: false },
      { name: 'browser.click', available: false },
    ],
    mcp: [
      { name: 'documents', available: true },
      { name: 'Browser', available: false },
    ],
  })
  tools.push('write')
  servers.push('Browser')
  expect(availability.tools[1]?.available).toBe(false)
  expect(availability.mcp[1]?.available).toBe(false)
  expect(Object.isFrozen(availability.tools[0])).toBe(true)
})

it('treats absent registrations as unavailable instead of assuming built-in or Office support', () => {
  const requirements = parseSkillRequirements({
    'nawa-required-tools': 'read, edit_document',
    'nawa-required-mcp': 'office',
  })!
  expect(skillRequirementAvailability(requirements, [], [])).toEqual({
    tools: [
      { name: 'read', available: false },
      { name: 'edit_document', available: false },
    ],
    mcp: [{ name: 'office', available: false }],
  })
})

it('distinguishes unchecked, denied and discovered MCP operations from local tools', () => {
  const status = skillRequirementAvailability(
    { tools: ['read', 'win:Type', 'win:Shortcut', 'web:read', 'missing:x'], mcp: ['win'] },
    ['read'],
    ['win', 'web'],
    (server, name) => (server === 'web' ? null : name === 'Type'),
  )
  expect(status.tools.map((t) => t.available)).toEqual([true, true, false, null, false])
})
