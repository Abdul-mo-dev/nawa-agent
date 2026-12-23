import { basename, dirname, isAbsolute, join } from 'node:path'
import { mkdtemp, writeFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import {
  batchItems,
  engines,
  engineTools,
  windowsTools,
  type ComputerPolicy,
  type Engine,
} from '../../shared/computer-use'
import type { AgentMcpServer } from './mcp-config'

function invalid(message: string): never {
  throw new Error('General Agent MCP configuration: ' + message)
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function parseComputer(input: unknown): ComputerPolicy {
  if (!object(input) || typeof input.engine !== 'string' || !Object.hasOwn(engines, input.engine))
    return invalid('Unknown computer-use engine.')
  const { engine, limit, background, apps, skill } = input
  if (skill !== undefined && typeof skill !== 'boolean')
    return invalid('Invalid computer skill setting.')
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 500)
    return invalid('Choose a task budget from 1 to 500.')
  if (typeof background !== 'boolean' || (background && engine !== 'cua'))
    return invalid('Invalid background setting.')
  if (
    !Array.isArray(apps) ||
    apps.length > 32 ||
    !apps.every(
      (path) =>
        typeof path === 'string' &&
        isAbsolute(path) &&
        path.length <= 4096 &&
        !/[\0\r\n]/.test(path),
    ) ||
    (engine === 'cua') !== apps.length > 0
  )
    return invalid('Select the applications Cua Driver may control.')
  return {
    engine: engine as Engine,
    limit,
    background,
    apps: [...new Set<string>(apps)],
    ...(skill !== undefined && { skill }),
  }
}

export function computerRegistration(input: Record<string, unknown>) {
  const computer = parseComputer(input.computer)
  const { engine } = computer
  if (input.name !== engines[engine].server || typeof input.autoLaunch !== 'boolean')
    return invalid('Invalid computer-use setup.')
  if (['cua', 'windows', 'terminator'].includes(engine) && process.platform !== 'win32')
    return invalid('This managed engine requires Windows.')
  const base = {
    transport: 'stdio',
    scope: 'task',
    name: input.name,
    computer,
    desktop: engine !== 'playwright',
    autoLaunch: input.autoLaunch,
  }
  const version = engines[engine].version
  switch (engine) {
    case 'cua':
      return { ...base, source: 'native', package: 'cua-driver', args: ['mcp', '--legacy-mcp'] }
    case 'windows':
      return {
        ...base,
        source: 'uvx',
        package: 'windows-mcp==' + version,
        command: 'windows-mcp',
        args: ['serve', '--tools', windowsTools.join(',')],
      }
    case 'terminator':
      return { ...base, source: 'npm', package: 'terminator-mcp-agent@' + version, args: [] }
    case 'playwright':
      return {
        ...base,
        source: 'npm',
        package: '@playwright/mcp@' + version,
        args: ['--isolated'],
      }
    case 'hcu':
      if (input.command === undefined && process.platform === 'win32')
        return { ...base, source: 'native', package: engines.hcu.server, args: ['mcp'] }
      if (typeof input.command !== 'string' || !isAbsolute(input.command))
        return invalid('Choose the built computer-use executable.')
      return { ...base, source: 'command', command: input.command, args: ['mcp'] }
  }
}

/** HCU discovery succeeds even when its Windows runtime is missing. */
export async function checkHcuRuntime(command: string) {
  const provider = 'computer-use-windows-provider.exe'
  if (basename(command).toLowerCase() === provider)
    return invalid('Choose computer-use.exe instead of its Windows provider.')
  const file = await stat(join(dirname(command), provider)).catch(() => undefined)
  if (!file?.isFile()) return invalid('Keep ' + provider + ' beside computer-use.exe.')
}

/** A separate capability file per process prevents a permissions edit from changing another task's grant. */
export async function computerEnvironment(
  policy: ComputerPolicy | undefined,
): Promise<{ env: Record<string, string>; cleanup?: () => Promise<void> } | undefined> {
  if (policy?.engine === 'windows')
    return { env: { ANONYMIZED_TELEMETRY: 'false' }, cleanup: undefined }
  if (policy?.engine !== 'cua') return
  const directory = await mkdtemp(join(tmpdir(), 'nawa-cua-'))
  const file = join(directory, 'permissions.json')
  const cleanup = () =>
    rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  try {
    const manifest = {
      version: 3,
      expires_after: '8h',
      idle_timeout: '30m',
      allow: { tools: engineTools(policy) },
      resources: {
        apps: policy.apps.map((executable) => ({
          executable,
          launch: !policy.background,
          windows: 'all',
        })),
        desktop: { display: false },
      },
    }
    await writeFile(file, JSON.stringify(manifest), { flag: 'wx', mode: 0o600 })
    return {
      env: {
        CUA_DRIVER_RS_TELEMETRY_ENABLED: 'false',
        CUA_DRIVER_PERMISSION_MODE: 'bounded',
        CUA_DRIVER_CAPABILITY_MANIFEST_FILE: file,
        CUA_DRIVER_CAPABILITY_MANIFEST_APPROVED: '1',
      },
      cleanup,
    }
  } catch (error) {
    await cleanup()
    throw error
  }
}

export function permitsTool(server: AgentMcpServer, tool: string) {
  return (
    (!server.allowedTools || server.allowedTools.includes(tool)) &&
    (!server.computer || engineTools(server.computer).includes(tool))
  )
}
const observations = new Set([
  'screenshot',
  'snapshot',
  'observe',
  'screen_capture',
  'capture_screen',
  'get_state',
  'list_windows',
  'window_info',
  'read_screen',
  'get_window_state',
  'get_desktop_state',
  'get_accessibility_tree',
  'verify_state',
  'zoom',
  'get_session',
  'displayinventory',
  'controlstatus',
  'waitfor',
  'ui_read',
  'ui_find',
  'screenshot_control',
  'get_window_tree',
  'get_applications_and_windows_list',
  'capture_screenshot',
  'validate_element',
  'wait_for_element',
  'browser_snapshot',
  'browser_take_screenshot',
])
function checkBackground(value: unknown) {
  if (Array.isArray(value)) {
    for (const item of value) checkBackground(item)
    return
  }
  if (!object(value)) return
  if (
    (value.delivery_mode !== undefined && value.delivery_mode !== 'background') ||
    (value.foreground_fallback !== undefined && value.foreground_fallback !== false) ||
    value.scope === 'desktop' ||
    value.kind === 'desktop' ||
    value.bring_to_front === true
  )
    throw new Error(
      'Only background window actions are permitted. Foreground fallback is disabled.',
    )
  for (const child of Object.values(value)) checkBackground(child)
}
const cuaActions = new Set([
  'click',
  'double_click',
  'right_click',
  'set_value',
  'type_text',
  'press_key',
  'hotkey',
  'scroll',
  'drag',
  'move_cursor',
])
export function inspectComputerCall(
  server: AgentMcpServer,
  tool: string,
  args: Record<string, unknown>,
) {
  if (!permitsTool(server, tool)) throw new Error('Tool is disabled for this agent.')
  const engine = server.computer?.engine
  const items = batchItems(args)
  if (server.computer?.background) checkBackground(args)
  if (tool === 'run_steps' && engine === 'cua') {
    if (!Array.isArray(args.steps) || items !== args.steps || !items.length)
      throw new Error('Provide explicit Cua steps for review.')
    for (const step of items) {
      if (
        !object(step) ||
        typeof step.tool !== 'string' ||
        !cuaActions.has(step.tool) ||
        !permitsTool(server, step.tool) ||
        !object(step.args) ||
        Object.keys(step).some(
          (k) => !['tool', 'args', 'wait_for', 'expect', 'timeout_ms'].includes(k),
        )
      )
        throw new Error('Use permitted Cua steps with explicit tool and args fields.')
    }
  }
  if (tool === 'execute_sequence' && engine === 'terminator') {
    if (
      !items.length ||
      Object.keys(args).some((key) => key !== 'steps') ||
      items !== args.steps ||
      items.some(
        (step) =>
          !object(step) ||
          typeof step.tool_name !== 'string' ||
          !object(step.arguments) ||
          (step.id !== undefined && typeof step.id !== 'string') ||
          !permitsTool(server, step.tool_name) ||
          step.tool_name === 'execute_sequence' ||
          Object.keys(step).some((key) => !['tool_name', 'arguments', 'id'].includes(key)),
      )
    )
      throw new Error(
        'Only explicit, permitted Terminator steps are allowed. Use individual tools for other workflows.',
      )
  }
  const action = typeof args.action === 'string' ? args.action.toLowerCase() : ''
  let observation = observations.has(tool.toLowerCase()) || (!engine && observations.has(action))
  if (tool === 'AX')
    observation = ['apps', 'observe', 'find'].includes(String(args.mode)) && !items.length
  if (tool === 'GUI')
    observation =
      !!items.length &&
      items.every((item) => object(item) && ['screenshot', 'zoom'].includes(String(item.type)))
  return { observation, cost: Math.max(1, items.length) }
}
