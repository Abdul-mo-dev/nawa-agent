import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import {
  checkHcuRuntime,
  computerRegistration,
  parseComputer,
  inspectComputerCall,
  computerEnvironment,
} from '../src/main/general-agent/computer-use'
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
  ['cua', 'desktop-automation'],
  ['playwright', 'browser-automation'],
  ['hcu', 'visual-computer-use'],
  ['windows', 'windows-control'],
  ['terminator', 'workflow-automation'],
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
  expect(() =>
    computerRegistration({ ...serverFor('hcu'), command: 'bad', autoLaunch: false }),
  ).toThrow()
  if (process.platform === 'win32')
    expect(computerRegistration({ ...serverFor('cua'), autoLaunch: true })).toMatchObject({
      args: ['mcp', '--legacy-mcp'],
      source: 'native',
    })
})
it('launches HCU in stdio mode and checks the companion executable before Windows discovery', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'nawa-hcu-'))
  try {
    const command = join(folder, 'computer-use.exe')
    const provider = join(folder, 'computer-use-windows-provider.exe')
    const preset = computerRegistration({ ...serverFor('hcu'), command, autoLaunch: true })
    expect(preset).toMatchObject({ command, args: ['mcp'], scope: 'task', desktop: true })
    await expect(checkHcuRuntime(command)).rejects.toThrow('computer-use-windows-provider.exe')
    await writeFile(provider, 'fixture')
    await expect(checkHcuRuntime(command)).resolves.toBeUndefined()
    await expect(checkHcuRuntime(provider)).rejects.toThrow('Choose computer-use.exe')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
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
it('allows explicit Terminator steps and rejects workflow references and nested scripts', () => {
  const run = (args: Record<string, unknown>) =>
    inspectComputerCall(serverFor('terminator'), 'execute_sequence', args)
  const step = { tool_name: 'click_element', arguments: { selector: 'button' } }
  expect(run({ steps: [step, step] }).cost).toBe(2)
  expect(() => run({ steps: [step], url: 'file:///workflow.ts' })).toThrow()
  expect(() => run({ steps: [{ ...step, steps: [step] }] })).toThrow()
  expect(() => run({ steps: [{ ...step, tool_name: 'run_script' }] })).toThrow()
})
it('distinguishes HCU observations from mixed actions', () => {
  const server = serverFor('hcu')
  expect(inspectComputerCall(server, 'AX', { mode: 'find' }).observation).toBe(true)
  expect(inspectComputerCall(server, 'AX', { mode: 'act' }).observation).toBe(false)
  expect(
    inspectComputerCall(server, 'GUI', { actions: [{ type: 'screenshot' }, { type: 'click' }] }),
  ).toEqual({ observation: false, cost: 2 })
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
