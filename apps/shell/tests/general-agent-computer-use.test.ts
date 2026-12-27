import { readFile } from 'node:fs/promises'
import { it, expect } from 'vitest'
import {
  describeCuaTool,
  computerRegistration,
  parseComputer,
  inspectComputerCall,
  computerEnvironment,
} from '../src/main/general-agent/computer-use'
import { deskDiveRelease } from '../src/main/general-agent/deskdive-install'
import { cuaRelease } from '../src/main/general-agent/cua-install'
import { computerImage } from '../src/main/general-agent/computer-image'
import { imageCanvasRuntime, decodeStillImage } from '../src/main/image-runtime'
import { engines, type Engine } from '../src/shared/computer-use'
import { computerSkillForRequest } from '../src/main/general-agent/computer-skills'

const serverFor = (engine: Engine) => ({
  name: engines[engine].server,
  command: process.execPath,
  computer: parseComputer({
    engine,
    limit: 50,
    background: engine === 'cua',
    apps: engine === 'cua' ? [process.execPath] : [],
  }),
})

it.each([
  ['deskdive', 'deskdive'],
  ['cua', 'desktop-automation'],
  ['playwright', 'browser-automation'],
] as const)(
  'selects the built-in skill for %s only within the approved engine scope',
  (engine, name) => {
    const server = serverFor(engine)
    const request = { id: 'catalog', name: 'mcp_list_tools', input: { server: server.name } }
    expect(computerSkillForRequest([server], request)).toBeUndefined()
    const active = { ...server, computer: { ...server.computer, skill: true } }
    const skill = computerSkillForRequest([active], request)
    expect(skill?.name).toBe(name)
    expect(skill?.body.length).toBeGreaterThan(100)
    expect(computerSkillForRequest([active], { ...request, name: 'mcp_call_tool' })).toEqual(skill)
    expect(computerSkillForRequest([active], { ...request, input: {} })?.name).toBe('computer-use')
    expect(computerSkillForRequest([active], { ...request, input: { server: '*' } })?.name).toBe(
      'computer-use',
    )
    expect(
      computerSkillForRequest([{ ...active, allowedTools: ['unknown'] }], request),
    ).toBeUndefined()
    expect(
      computerSkillForRequest([active], { ...request, input: { server: 'other' } }),
    ).toBeUndefined()
    expect(computerSkillForRequest([active], { ...request, name: 'read' })).toBeUndefined()
    expect(() => parseComputer({ ...active.computer, skill: 'untrusted content' })).toThrow(/skill/)
  },
)

it('keeps unavailable actions out of the specialist computer skill', () => {
  const server = serverFor('deskdive')
  const active = { ...server, computer: { ...server.computer, skill: true } }
  const request = { id: 'catalog', name: 'mcp_list_tools', input: { server: server.name } }
  for (const limits of [
    { allowedTools: ['desktop_act', 'desktop_observe'] },
    { visionUnavailable: true },
  ]) {
    const skill = computerSkillForRequest([{ ...active, ...limits }], request)
    expect(skill?.body).toContain('desktop_observe')
    expect(skill?.body).not.toContain('desktop_act')
  }
  expect(
    computerSkillForRequest([{ ...active, allowedTools: ['desktop_act'] }], request),
  ).toBeUndefined()
})

it('validates grants and restricts installs to reviewed commands and releases', () => {
  const computer = serverFor('cua').computer
  for (const bad of [
    { apps: [] },
    { apps: ['relative'] },
    { limit: 0 },
    { limit: 501 },
    { engine: 'unknown' },
    { engine: 'windows', apps: [] },
  ]) {
    expect(() => parseComputer({ ...computer, ...bad })).toThrow()
  }
  expect(cuaRelease('x64').url).toContain(engines.cua.version)
  expect(cuaRelease('arm64').digest).not.toBe(cuaRelease('x64').digest)
  expect(() => cuaRelease('ia32')).toThrow()
  expect(
    computerRegistration({
      ...serverFor('playwright'),
      args: ['--unsafe'],
      package: 'bad',
      autoLaunch: false,
    }),
  ).toMatchObject({
    source: 'npm',
    package: '@playwright/mcp@' + engines.playwright.version,
    desktop: false,
    scope: 'task',
    args: expect.arrayContaining(['--isolated']),
  })
  expect(parseComputer({ ...computer, background: false }).background).toBe(true)
  if (process.platform === 'win32')
    expect(computerRegistration({ ...serverFor('cua'), autoLaunch: true })).toMatchObject({
      args: ['mcp', '--legacy-mcp'],
      source: 'native',
    })
})

it('creates an isolated expiring Cua permission manifest and removes it after use', async () => {
  const env = await computerEnvironment(serverFor('cua').computer)
  const path = env!.env.CUA_DRIVER_CAPABILITY_MANIFEST_FILE!
  try {
    expect(env!.env.CUA_DRIVER_PERMISSION_MODE).toBe('bounded')
    expect(env!.env.CUA_DRIVER_RS_TELEMETRY_ENABLED).toBe('false')
    const manifest = JSON.parse(await readFile(path, 'utf8'))
    expect(manifest).toMatchObject({
      version: 3,
      expires_after: '8h',
      resources: {
        apps: [{ executable: process.execPath, launch: false }],
        desktop: { display: false },
      },
    })
    expect(manifest.allow.tools).not.toContain('launch_app')
  } finally {
    await env?.cleanup?.()
  }
  await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' })
})
it('advertises only window-scoped background input even for previously unrestricted Cua installs', () => {
  const properties = {
    scope: { enum: ['window', 'desktop'] },
    delivery_mode: { enum: ['background', 'foreground'] },
    foreground_fallback: { type: 'boolean' },
    target: {
      properties: { kind: { enum: ['window', 'desktop'] }, display_id: { type: 'string' } },
    },
  }
  describeCuaTool({ name: 'click', inputSchema: { type: 'object', properties } })
  expect(properties).not.toHaveProperty('foreground_fallback')
  expect(properties).toMatchObject({
    scope: { enum: ['window'] },
    delivery_mode: { enum: ['background'] },
    target: { properties: { kind: { enum: ['window'] } } },
  })
  const server = serverFor('cua')
  server.computer.background = false
  expect(() => inspectComputerCall(server, 'click', { delivery_mode: 'foreground' })).toThrow(
    /background/,
  )
})
it('guards nested foreground actions and specialist permissions', () => {
  const server = serverFor('cua')
  const step = { tool: 'click', args: { delivery_mode: 'background' } }
  expect(inspectComputerCall(server, 'run_steps', { steps: [step, step] })).toEqual({
    cost: 2,
    observation: false,
  })
  for (const args of [
    { delivery_mode: 'foreground' },
    { foreground_fallback: true },
    { target: { scope: 'desktop' } },
    { capture_scope: 'desktop' },
  ]) {
    expect(() => inspectComputerCall(server, 'run_steps', { steps: [{ ...step, args }] })).toThrow(
      /background/,
    )
  }
  expect(() =>
    inspectComputerCall({ ...server, allowedTools: ['run_steps'] }, 'run_steps', { steps: [step] }),
  ).toThrow()
  expect(() => inspectComputerCall(server, 'launch_app', {})).toThrow()
  expect(() => inspectComputerCall(serverFor('playwright'), 'browser_evaluate', {})).toThrow()
})

it('returns the crop transform and never substitutes a full image for an invalid crop', async () => {
  const runtime = await imageCanvasRuntime()
  const data = (await runtime.createCanvas(2048, 1024).encode('png')).toString('base64')
  const region = { x: 48, y: 24, width: 2000, height: 1000 }
  const result = await computerImage(data, region, 500000)
  expect(result?.transform).toMatchObject({
    ...region,
    sourceWidth: 2048,
    outputWidth: 1536,
    outputHeight: 768,
  })
  expect((await decodeStillImage(Buffer.from(result!.data, 'base64'))).width).toBe(1536)
  expect(await computerImage(data, { ...region, x: 49 }, 500000)).toBeUndefined()
})

it('pins the reviewed native DeskDive assets and setup arguments', () => {
  const computer = serverFor('deskdive').computer
  expect(computerRegistration({ name: 'deskdive', computer, autoLaunch: true })).toMatchObject({
    package: 'deskdive',
    source: 'native',
    args: ['mcp', '--review-policy', 'standard'],
    desktop: true,
    scope: 'task',
  })
  for (const [platform, arch] of [
    ['win32', 'x64'],
    ['linux', 'x64'],
    ['linux', 'arm64'],
    ['darwin', 'x64'],
    ['darwin', 'arm64'],
  ]) {
    const release = deskDiveRelease(platform, arch)
    expect(release.url).toContain(
      '/lymvista/DeskDive/releases/download/v' + engines.deskdive.version + '/',
    )
    expect(release.digest).toMatch(/^[a-f0-9]{64}$/)
    expect(release.bytes).toBeGreaterThan(0)
  }
  expect(() => deskDiveRelease('win32', 'arm64')).toThrow()
})
it('bounds DeskDive workflows, blocks and implicit actions', () => {
  const server = serverFor('deskdive')
  const check = (args: Record<string, unknown>) => inspectComputerCall(server, 'desktop_act', args)
  const steps = Array(12).fill({ click: {} })
  expect(check({ request_id: '1', workflow: { steps } })).toEqual({ observation: false, cost: 12 })
  expect(check({ update: { block: steps.slice(0, 3) } }).cost).toBe(3)
  expect(() => check({ update: { block: steps } })).toThrow()
  expect(() => check({ request_id: '2', workflow: { steps: [...steps, ...steps] } })).toThrow()
  expect(() => check({ update: { block: steps }, action: { text: 'x' } })).toThrow()
  expect(() => check({ workflow: { steps } })).toThrow(/request_id/)
  expect(() => check({ update: { semantic_action: { intent: 'launch_app' } } })).toThrow()
  expect(() => inspectComputerCall(server, 'session_status', { take_command: true })).toThrow()
})
