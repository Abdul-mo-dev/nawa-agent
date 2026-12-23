export const engines = {
  cua: { name: 'Cua Driver', server: 'cua-driver', version: '0.79.3' },
  playwright: { name: 'Playwright', server: 'playwright', version: '0.0.88' },
  hcu: { name: 'Microsoft Hybrid Computer Use', server: 'hybrid-computer-use', version: '1.0.1' },
  windows: { name: 'Windows-MCP', server: 'windows-mcp', version: '0.9.1' },
  terminator: { name: 'Terminator', server: 'terminator', version: '0.24.28' },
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
  command?: string
  autoLaunch: boolean
}

export const cuaTools = [
  'start_session',
  'end_session',
  'get_session',
  'list_windows',
  'get_window_state',
  'get_accessibility_tree',
  'verify_state',
  'set_value',
  'zoom',
  'click',
  'double_click',
  'right_click',
  'scroll',
  'drag',
  'move_cursor',
  'type_text',
  'press_key',
  'hotkey',
  'run_steps',
]
export const windowsTools = [
  'Snapshot',
  'Screenshot',
  'DisplayInventory',
  'ControlStatus',
  'WaitFor',
  'Click',
  'Type',
  'Scroll',
  'Move',
  'Shortcut',
  'App',
]
export const terminatorTools = [
  'get_applications_and_windows_list',
  'get_window_tree',
  'capture_screenshot',
  'validate_element',
  'wait_for_element',
  'activate_element',
  'click_element',
  'type_into_element',
  'press_key',
  'invoke_element',
  'scroll_element',
  'select_option',
  'set_selected',
  'set_value',
  'mouse_drag',
  'open_application',
  'delay',
  'execute_sequence',
  'stop_execution',
]
export function engineTools(policy: ComputerPolicy) {
  switch (policy.engine) {
    case 'cua':
      return policy.background ? cuaTools : [...cuaTools, 'launch_app']
    case 'windows':
      return windowsTools
    case 'hcu':
      return ['AX', 'GUI']
    case 'terminator':
      return terminatorTools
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
