import { cuaInputs } from '../../shared/computer-use'
import type { Connection } from './mcp-client'

type Args = Record<string, unknown>
function object(value: unknown): value is Args {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

type WindowView = {
  connection: Connection
  pid: number
  window: number
  snapshot?: string
  revision?: string
  session: unknown
}

function matches(view: WindowView, args: Args, defaults?: Args) {
  // No implicit resolution by application or window title in a reviewed sequence.
  if (
    args.app !== undefined ||
    args.window !== undefined ||
    (args.session !== undefined && args.session !== view.session)
  )
    return false
  const target = args.target
  if (
    target !== undefined &&
    (!object(target) ||
      target.kind !== 'window' ||
      target.pid !== view.pid ||
      target.window_id !== view.window)
  )
    return false
  const pid = args.pid ?? defaults?.pid
  const window = args.window_id ?? defaults?.window_id
  if ((pid !== undefined && pid !== view.pid) || (window !== undefined && window !== view.window))
    return false
  if (args.ui_tree_revision !== undefined && String(args.ui_tree_revision) !== view.revision)
    return false
  if (args.element_token !== undefined) {
    return (
      typeof args.element_token === 'string' &&
      !!view.snapshot &&
      args.element_token.startsWith(view.snapshot + ':') &&
      /^\d+$/.test(args.element_token.slice(view.snapshot.length + 1))
    )
  }
  return target !== undefined || (pid === view.pid && window === view.window)
}

// Evidence is single-use, local to the task, and bound to the exact transport.
export class ComputerEvidence {
  private window?: WindowView
  private screen?: { connection: Connection; full: boolean }
  private handoff = 0

  clear() {
    this.window = undefined
    this.screen = undefined
    this.handoff++
  }
  get generation() {
    return this.handoff
  }

  checkCua(connection: Connection, name: string, args: Args) {
    if (name === 'get_window_state' || name === 'start_session' || name === 'end_session')
      this.window = undefined
    if (!cuaInputs.includes(name) && name !== 'run_steps') return
    const view = this.window
    this.window = undefined
    const failure = () => {
      throw new Error(
        'Observe the exact target with get_window_state before each Cua input. Use the current pid and window_id or a fresh element_token.',
      )
    }
    if (!view || view.connection !== connection || view.session !== args.session) return failure()
    if (name === 'run_steps') {
      if (
        args.app !== undefined ||
        args.window !== undefined ||
        (args.pid !== undefined && args.pid !== view.pid) ||
        (args.window_id !== undefined && args.window_id !== view.window) ||
        !Array.isArray(args.steps) ||
        !args.steps.every(
          (step) => object(step) && object(step.args) && matches(view, step.args, args),
        )
      )
        failure()
    } else if (!matches(view, args)) failure()
  }

  recordCua(
    connection: Connection,
    name: string,
    args: Args,
    text: string,
    hasImage: boolean,
    failed: boolean,
  ) {
    if (failed || (name === 'verify_state' && !/^verify_state: satisfied\b/.test(text))) {
      this.window = undefined
      return
    }
    if (name !== 'get_window_state') return
    const { pid, window_id: window } = args
    if (
      typeof pid !== 'number' ||
      typeof window !== 'number' ||
      !Number.isSafeInteger(pid) ||
      !Number.isSafeInteger(window) ||
      pid < 1 ||
      window < 1
    )
      return
    const header = text.split('\n', 1)[0]
    const actualPid = header.match(/\bpid=(\d+)\b/)?.[1],
      actualWindow = header.match(/\bwindow_id=(\d+)\b/)?.[1]
    if ((actualPid && +actualPid !== pid) || (actualWindow && +actualWindow !== window)) return
    // A lifecycle reply, a bare header or an error string provides no UI evidence.
    const tree =
      actualPid &&
      actualWindow &&
      /\belements=[1-9]\d*\b/.test(header) &&
      text.slice(header.length).trim()
    if (!tree && !hasImage) return
    this.window = {
      connection,
      pid,
      window,
      session: args.session,
      snapshot: header.match(/\bsnapshot_id=(\w+)/)?.[1],
      revision: header.match(/\bui_tree_revision=(\d+)/)?.[1],
    }
  }

  takeDeskDive(connection: Connection, workflow: boolean) {
    const screen = this.screen
    this.screen = undefined
    if (!screen || screen.connection !== connection || (workflow && !screen.full))
      throw new Error(
        'Get a fresh full desktop_observe with a vision model from this connection before acting.',
      )
  }

  recordDeskDive(
    connection: Connection,
    generation: number,
    name: string,
    args: Args,
    region: unknown,
    metadata: unknown,
  ) {
    if (
      generation !== this.handoff ||
      args.include_image === false ||
      args.since_observation_id !== undefined
    )
      return
    // A returned action frame may support a single action. Workflows need a dedicated full view.
    const full =
      name === 'desktop_observe' && !region && !args.roi && !args.source && fullFrame(metadata)
    this.screen = { connection, full }
  }
}

function fullFrame(result: unknown) {
  if (!object(result)) return false
  const viewport = object(result.viewport) ? result.viewport : undefined
  const size = viewport?.source_raster
  const bounds = object(result.bounds) ? result.bounds : undefined
  const width = Array.isArray(size) ? size[0] : bounds?.width
  const height = Array.isArray(size) ? size[1] : bounds?.height
  if (typeof width !== 'number' || typeof height !== 'number' || width <= 0 || height <= 0)
    return false
  return [result.roi, viewport?.crop].every(
    (area) =>
      area == null ||
      (object(area) &&
        area.x === 0 &&
        area.y === 0 &&
        area.width === width &&
        area.height === height),
  )
}
