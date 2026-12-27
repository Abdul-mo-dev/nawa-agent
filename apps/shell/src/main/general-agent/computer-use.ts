import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { isAbsolute, join } from 'node:path'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import {
  batchItems,
  computerPrerequisites,
  engines,
  engineTools,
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
    background: engine === 'cua',
    apps: [...new Set<string>(apps)],
    ...(skill !== undefined && { skill }),
  }
}

export function computerRegistration(input: Record<string, unknown>) {
  const computer = parseComputer(input.computer)
  const { engine } = computer
  if (input.name !== engines[engine].server || typeof input.autoLaunch !== 'boolean')
    return invalid('Invalid computer-use setup.')
  if (engine === 'cua' && process.platform !== 'win32')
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
    case 'deskdive':
      return {
        ...base,
        source: 'native',
        package: engines.deskdive.server,
        args: ['mcp', '--review-policy', 'standard'],
      }
    case 'cua':
      return { ...base, source: 'native', package: 'cua-driver', args: ['mcp', '--legacy-mcp'] }
    case 'playwright':
      return {
        ...base,
        source: 'npm',
        package: '@playwright/mcp@' + version,
        args: ['--isolated'],
      }
  }
}

/** A separate capability file per process prevents a permissions edit from changing another task's grant. */
export async function computerEnvironment(
  policy: ComputerPolicy | undefined,
): Promise<{ env: Record<string, string>; cleanup?: () => Promise<void> } | undefined> {
  if (policy?.engine === 'deskdive') {
    // Stdio inherits a minimal environment. Pass through display/session variables only.
    const keys =
      process.platform === 'linux'
        ? [
            'DISPLAY',
            'XAUTHORITY',
            'WAYLAND_DISPLAY',
            'XDG_RUNTIME_DIR',
            'XDG_SESSION_TYPE',
            'XDG_CURRENT_DESKTOP',
            'DBUS_SESSION_BUS_ADDRESS',
            'HYPRLAND_INSTANCE_SIGNATURE',
          ]
        : []
    return {
      env: Object.fromEntries(
        keys.flatMap((key) => (process.env[key] ? [[key, process.env[key]!]] : [])),
      ),
    }
  }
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
          launch: false,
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
    (!server.computer ||
      (engineTools(server.computer).includes(tool) &&
        !(
          server.visionUnavailable &&
          server.computer.engine === 'deskdive' &&
          tool === 'desktop_act'
        ) &&
        (!server.allowedTools ||
          computerPrerequisites(server.computer.engine, tool, server.allowedTools).length === 0)))
  )
}
// Keep potentially destructive shortcuts out of blanket task consent. The model
// can also request fresh review for a sensitive click whose intent only it sees.
export function needsComputerReview(input: Record<string, unknown>) {
  if (input.requireConfirmation === true) return true
  const args = input.arguments
  if (!object(args)) return false
  const keys =
    input.tool === 'desktop_act' && object(args.action)
      ? args.action.key
      : input.tool === 'hotkey' || input.tool === 'press_key'
        ? args
        : undefined
  if (!keys) return false
  const chord = object(keys) ? (keys.chord ?? keys.keys ?? keys.key) : keys
  const names = (Array.isArray(chord) ? chord : [chord]).flatMap((key) =>
    typeof key === 'string' ? key.toLowerCase().split(/[+\s]+/) : [],
  )
  return (
    names.some((k) => k === 'delete' || k === 'del') ||
    (names.some((k) => k === 'enter' || k === 'return') &&
      (names.some((k) => k === 'ctrl' || k === 'control' || k === 'cmd' || k === 'meta') ||
        (object(keys) && !!keys.modifiers)))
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
    value.capture_scope === 'desktop' ||
    value.kind === 'desktop' ||
    value.bring_to_front === true
  )
    throw new Error(
      'Only background window actions are permitted. Foreground fallback is disabled.',
    )
  for (const child of Object.values(value)) checkBackground(child)
}
const cuaActions: Record<string, string> = {
  click: 'Click a control. Prefer a current element_token.',
  double_click: 'Double-click a control in the approved window.',
  right_click: 'Open the context menu at the target.',
  set_value: 'Set a UI Automation control value.',
  type_text: 'Insert text in the target control.',
  press_key: 'Send one key to the target.',
  hotkey: 'Send a key combination, for example ["ctrl", "t"].',
  scroll: 'Scroll the target region.',
  drag: 'Drag between window-local screenshot points.',
  move_cursor: 'Move the agent cursor overlay without moving the physical pointer.',
}
/** Resolve nested steps identically for the approval UI and execution budget. */
export function computerSteps(server: AgentMcpServer, args: Record<string, unknown>): unknown[] {
  if (server.computer?.engine !== 'deskdive') return batchItems(args)
  const workflow = object(args.workflow) ? args.workflow.steps : undefined
  const block = object(args.update) ? args.update.block : undefined
  return Array.isArray(workflow) ? workflow : Array.isArray(block) ? block : []
}

// The native catalog advertises foreground retries and whole-desktop input.
// Narrow the model-facing copy to the same policy enforced by checkBackground.
export function describeCuaTool(tool: Tool, allowedTools?: readonly string[]) {
  const props = tool.inputSchema.properties
  if (!object(props)) return
  if (object(props.delivery_mode)) props.delivery_mode = { type: 'string', enum: ['background'] }
  delete props.foreground_fallback
  if (object(props.scope)) props.scope = { type: 'string', enum: ['window'] }
  if (object(props.capture_scope)) props.capture_scope = { type: 'string', enum: ['window'] }
  if (
    object(props.target) &&
    object(props.target.properties) &&
    object(props.target.properties.kind)
  ) {
    props.target.properties.kind = { type: 'string', enum: ['window'] }
    delete props.target.properties.display_id
    props.target.description = 'Exact approved window with pid and window_id.'
  }
  if (tool.name === 'get_window_state') {
    if (object(props.pid)) props.pid.description = 'Process ID from list_windows.'
    if (object(props.window_id))
      props.window_id.description = 'Window handle from list_windows for this process.'
  } else if (tool.name === 'list_windows')
    tool.description =
      'Find approved open windows and their pid and window_id before requesting get_window_state.'
  else if (tool.name === 'get_accessibility_tree')
    tool.description = 'Legacy tree lookup. Prefer get_window_state for the selected window.'
  else if (tool.name === 'run_steps') {
    tool.description =
      'Run explicit background steps with tool and args in the selected window. Each step requires review.'
    if (object(props.steps) && object(props.steps.items) && object(props.steps.items.properties)) {
      delete props.app
      delete props.window
      props.steps.description =
        'Use the observed pid and window_id for every step. Execution stops on the first failure.'
      const items = props.steps.items
      items.required = ['tool', 'args']
      items.additionalProperties = false
      const fields = props.steps.items.properties
      if (object(fields.tool) && Array.isArray(fields.tool.enum))
        fields.tool.enum = fields.tool.enum.filter(
          (k) =>
            typeof k === 'string' &&
            Object.hasOwn(cuaActions, k) &&
            (!allowedTools || allowedTools.includes(k)),
        )
    }
  } else if (Object.hasOwn(cuaActions, tool.name))
    tool.description = cuaActions[tool.name] + ' Background only. Stop if blocked.'
}

const deskDiveActions = new Set([
  'move',
  'click',
  'scroll',
  'drag',
  'key',
  'text',
  'wait',
  'inspect',
  'release',
  'release_all',
])
// Filter the copy prepared for the model. Keep the native schema for SDK validation.
export function describeDeskDiveTool(tool: Tool) {
  const props = tool.inputSchema.properties
  if (!object(props)) return
  if (tool.name === 'session_status') {
    delete props.take_command
    delete props.request_id
    tool.description =
      'Read DeskDive readiness, pause or local review state. Use get_result to check a previous request ID.'
  }
  if (tool.name !== 'desktop_act') return
  tool.description =
    'After desktop_observe submit one mouse or keyboard action. Use return_observation for a fresh screen. Workflows and update blocks require separate step review.'
  if (object(props.update) && object(props.update.properties)) {
    delete props.update.properties.semantic_action
    // The ready variant repeats the entire top-level action schema.
    delete props.update.properties.ready
  }
  const actions = object(props.action) ? props.action.properties : undefined
  if (!object(actions)) return
  for (const key of Object.keys(actions)) if (!deskDiveActions.has(key)) delete actions[key]
  const click = actions.click
  if (object(click) && object(click.properties) && object(click.properties.count))
    click.properties.count.maximum = 3
}

function checkDeskDiveAction(args: Record<string, unknown>, steps: unknown[]) {
  const { workflow, update, action } = args
  if ([workflow, update, action].filter((value) => value !== undefined).length !== 1)
    throw new Error('Choose one explicit DeskDive action, update or workflow.')
  if (workflow !== undefined || (object(update) && 'block' in update)) {
    if (
      workflow !== undefined &&
      (typeof args.request_id !== 'string' || !/^\d+$/.test(args.request_id))
    )
      throw new Error('DeskDive workflows need a decimal string request_id.')
    const allowed = ['click', 'move', 'press_key', 'scroll', 'type_text', 'wait']
    if (
      (object(update) && Object.keys(update).length !== 1) ||
      !steps.length ||
      steps.length > (workflow !== undefined ? 12 : 3) ||
      steps.some(
        (step) =>
          !object(step) ||
          Object.keys(step).length !== 1 ||
          !allowed.includes(Object.keys(step)[0]),
      )
    )
      throw new Error(
        'Provide explicit DeskDive steps for review. Workflows allow 1–12 steps and blocks allow 1–3.',
      )
    return
  }
  const single = action
  if (
    !object(single) ||
    Object.keys(single).length !== 1 ||
    !deskDiveActions.has(Object.keys(single)[0])
  )
    throw new Error(
      'Use one explicit DeskDive mouse, keyboard or inspection action. For guidance use overlay_annotate.',
    )
  if (
    object(single.click) &&
    (!Number.isInteger(single.click.count) ||
      Number(single.click.count) < 1 ||
      Number(single.click.count) > 3)
  )
    throw new Error('Use one, two or three clicks per DeskDive action.')
}
export function inspectComputerCall(
  server: AgentMcpServer,
  tool: string,
  args: Record<string, unknown>,
) {
  if (!permitsTool(server, tool)) throw new Error('Tool is disabled for this agent.')
  const engine = server.computer?.engine
  const items = computerSteps(server, args)
  if (engine === 'deskdive') {
    if (tool === 'desktop_act') checkDeskDiveAction(args, items)
    if (tool === 'session_status' && ('take_command' in args || 'request_id' in args))
      throw new Error('Nawa owns the task. Do not import DeskDive commands.')
    return { observation: tool === 'desktop_observe', cost: Math.max(1, items.length) }
  }
  if (engine === 'cua') checkBackground(args)
  if (tool === 'run_steps' && engine === 'cua') {
    if (!Array.isArray(args.steps) || items !== args.steps || !items.length)
      throw new Error('Provide explicit Cua steps for review.')
    for (const step of items) {
      if (
        !object(step) ||
        typeof step.tool !== 'string' ||
        !Object.hasOwn(cuaActions, step.tool) ||
        !permitsTool(server, step.tool) ||
        !object(step.args) ||
        Object.keys(step).some(
          (k) => !['tool', 'args', 'wait_for', 'expect', 'timeout_ms'].includes(k),
        )
      )
        throw new Error('Use permitted Cua steps with explicit tool and args fields.')
    }
  }
  const action = typeof args.action === 'string' ? args.action.toLowerCase() : ''
  const observation =
    engine === 'cua'
      ? tool === 'get_window_state'
      : observations.has(tool.toLowerCase()) || (!engine && observations.has(action))
  return { observation, cost: Math.max(1, items.length) }
}
