export function supportsDeskDive(platform: string, arch: string) {
  return (
    (platform === 'win32' && arch === 'x64') ||
    ((platform === 'darwin' || platform === 'linux') && (arch === 'arm64' || arch === 'x64'))
  )
}
export const engines = {
  cua: { name: 'Cua Driver', server: 'cua-driver', version: '0.79.3', mode: 'background' },
  deskdive: { name: 'DeskDive', server: 'deskdive', version: '0.5.1', mode: 'foreground' },
  playwright: { name: 'Playwright', server: 'playwright', version: '0.0.88', mode: 'browser' },
} as const

export type Engine = keyof typeof engines
export type ComputerPolicy = {
  engine: Engine
  limit: number
  background: boolean
  apps: string[]
  skill?: boolean
}
export type SetupComputer = {
  action: 'setupComputer'
  name: string
  computer: ComputerPolicy
  autoLaunch: boolean
}

export const deskDiveTools = [
  'desktop_observe',
  'desktop_act',
  'session_status',
  'session_stop',
  'session_resume',
  'overlay_annotate',
]
export const cuaInputs = [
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
]
export const cuaTools = [
  'start_session',
  'end_session',
  'get_session',
  'list_windows',
  'get_window_state',
  'get_accessibility_tree',
  'verify_state',
  'zoom',
  ...cuaInputs,
  'run_steps',
]
export function computerPrerequisites(engine: Engine, tool: string, selection: readonly string[]) {
  const missing: string[] = []
  if (engine === 'deskdive' && tool === 'desktop_act') {
    for (const name of ['desktop_observe', 'session_status'])
      if (!selection.includes(name)) missing.push(name)
  }
  if (engine === 'cua' && (tool === 'run_steps' || cuaInputs.includes(tool))) {
    if (!selection.includes('get_window_state')) missing.push('get_window_state')
    if (tool === 'run_steps' && !selection.some((n) => cuaInputs.includes(n)))
      missing.push(cuaInputs.join(' / '))
  }
  return missing
}

export function engineTools(policy: ComputerPolicy) {
  switch (policy.engine) {
    case 'deskdive':
      return deskDiveTools
    case 'cua':
      return cuaTools
    case 'playwright':
      return [
        'browser_navigate',
        'browser_navigate_back',
        'browser_click',
        'browser_close',
        'browser_fill_form',
        'browser_hover',
        'browser_press_key',
        'browser_select_option',
        'browser_snapshot',
        'browser_take_screenshot',
        'browser_tabs',
        'browser_type',
        'browser_wait_for',
        'browser_drag',
        'browser_resize',
        'browser_handle_dialog',
        'browser_check',
        'browser_uncheck',
        'browser_mouse_click_xy',
        'browser_mouse_move_xy',
        'browser_mouse_drag_xy',
        'browser_mouse_wheel',
      ]
  }
}

/** Each listed item needs explicit review before submitting a compound call. */
export function batchItems(args: Record<string, unknown>) {
  for (const key of [
    'actions',
    'steps',
    'sequence',
    'fields',
    'operations',
    'edits',
    'commands',
    'inputs',
    'queries',
  ]) {
    const items = args[key]
    if (Array.isArray(items) && items.length) return items
  }
  return []
}
