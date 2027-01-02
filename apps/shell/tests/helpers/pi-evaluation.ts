import { createHash, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  runPiTurn,
  type PiApproval,
  type PiModel,
  type PiToolEvent,
} from '../../src/main/general-agent/pi'

export interface PiEvaluationConfig {
  endpoint: string
  model: string
  apiKey: string
  contextWindow: number
  maxTokens: number
  maxRequests: number
  timeoutMs: number
  repetitions: number
  reasoning: 'default' | 'off' | 'low' | 'medium' | 'high'
}

function integer(value: string | undefined, fallback: number, min: number, max: number) {
  const parsed = value === undefined ? fallback : Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max)
    throw new Error(`Evaluation limits must be integers between ${min} and ${max}.`)
  return parsed
}

/** Only this suite's explicit opt-in may enable model requests. */
export function piEvaluationConfig(env: NodeJS.ProcessEnv): PiEvaluationConfig | undefined {
  if (!env.NAWA_PI_TEST_URL) return undefined
  const endpoint = new URL(env.NAWA_PI_TEST_URL)
  if (
    !['http:', 'https:'].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  )
    throw new Error(
      'NAWA_PI_TEST_URL must be an HTTP(S) model base URL without credentials, a query or a fragment.',
    )
  const model = env.NAWA_PI_TEST_MODEL?.trim()
  if (!model) throw new Error('Set NAWA_PI_TEST_MODEL to the model alias served by that endpoint.')
  const reasoning = env.NAWA_PI_TEST_REASONING ?? 'default'
  if (!['default', 'off', 'low', 'medium', 'high'].includes(reasoning))
    throw new Error('Unsupported NAWA_PI_TEST_REASONING value.')
  const contextWindow = integer(env.NAWA_PI_TEST_CONTEXT, 16384, 4096, 1048576)
  const maxTokens = integer(env.NAWA_PI_TEST_OUTPUT, 2048, 256, 32768)
  if (maxTokens >= contextWindow)
    throw new Error('Evaluation output limit must be smaller than context.')
  return {
    endpoint: endpoint.href.replace(/\/$/, ''),
    model,
    apiKey: env.NAWA_PI_TEST_API_KEY ?? '',
    contextWindow,
    maxTokens,
    maxRequests: integer(env.NAWA_PI_TEST_REQUESTS, 12, 2, 40),
    timeoutMs: integer(env.NAWA_PI_TEST_TIMEOUT_MS, 180000, 1000, 600000),
    repetitions: integer(env.NAWA_PI_TEST_REPETITIONS, 1, 1, 5),
    reasoning: reasoning as PiEvaluationConfig['reasoning'],
  }
}

export function evaluationProfile(config: PiEvaluationConfig) {
  const profile = {
    route: 'general-agent/pi',
    api: 'openai-completions',
    endpoint: config.endpoint,
    model: config.model,
    contextWindow: config.contextWindow,
    maxTokens: config.maxTokens,
    maxTokensField: 'max_tokens',
    reasoning: config.reasoning,
    local: true,
  }
  return {
    ...profile,
    configurationSha256: createHash('sha256').update(JSON.stringify(profile)).digest('hex'),
    remoteModelFingerprint: 'unknown',
  }
}

export interface EvaluationCheck {
  name: string
  passed: boolean
}
export interface EvaluationApproval {
  id: string
  tool: string
  allowed: boolean
  target?: string
  result?: 'completed' | 'failed' | 'cancelled'
}
export interface RequestMeasurement {
  requestBytes: number
  status?: number
  elapsedMs: number
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
  transportFailed?: boolean
}
export interface PiEvaluationContext {
  cwd: string
  nonce: string
  answers: string[]
  approvals: EvaluationApproval[]
  tools: PiToolEvent[]
  stopReason?: 'deadline' | 'request-limit' | 'intentional-stop'
  run(prompt: string): Promise<void>
  stop(): void
  read(path: string): Promise<string | undefined>
}
export interface PiEvaluationScenario {
  id: string
  language: 'en' | 'ja' | 'ar'
  category: string
  fixtures(nonce: string): Record<string, string>
  writes: string[]
  hostTools?(
    context: PiEvaluationContext,
  ): NonNullable<Parameters<typeof runPiTurn>[0]['hostTools']>
  execute(context: PiEvaluationContext): Promise<void>
  checks(context: PiEvaluationContext): Promise<EvaluationCheck[]>
}
export interface PiEvaluationTrial {
  id: string
  repetition: number
  language: PiEvaluationScenario['language']
  category: string
  status: 'success' | 'partial' | 'failure' | 'skipped'
  error?: string
  checks: EvaluationCheck[]
  elapsedMs: number
  firstTextMs?: number
  turns: number
  modelAttempts: number
  modelFailures: number
  requests: RequestMeasurement[]
  tools: {
    proposed: number
    schemaAccepted: number
    approved: number
    denied: number
    notReviewed: number
    completed: number
    errors: number
    repeatedProposals: number
  }
  toolTrace: Array<{
    tool: string
    phase: 'approval' | 'result'
    outcome: 'approved' | 'declined' | 'completed' | 'failed' | 'cancelled'
    target?: string
  }>
  outputs: { path: string; sha256: string; bytes: number }[]
  stopReason?: PiEvaluationContext['stopReason']
}

export function evaluationStatus(
  checks: EvaluationCheck[],
  runtimeFailed: boolean,
): PiEvaluationTrial['status'] {
  if (!runtimeFailed && checks.length > 0 && checks.every((check) => check.passed)) return 'success'
  return checks.some((check) => check.passed) ? 'partial' : 'failure'
}

/** The runner never approves a command, an arbitrary path or a link outside its fixed fixtures. */
export async function approveEvaluationTool(
  cwd: string,
  request: PiApproval,
  reads: readonly string[],
  writes: readonly string[],
  hostNames: readonly string[] = [],
): Promise<{ allowed: boolean; target?: string }> {
  if (hostNames.includes(request.name)) return { allowed: true }
  if (!['read', 'ls', 'write', 'edit'].includes(request.name)) return { allowed: false }
  const raw = request.input.path ?? (request.name === 'ls' ? '.' : undefined)
  if (typeof raw !== 'string' || !raw || /[\0\r\n]/.test(raw) || /^[~@]/.test(raw))
    return { allowed: false }
  const path = resolve(cwd, raw)
  const target = relative(cwd, path)
  if (target === '..' || target.startsWith(`..${sep}`) || isAbsolute(target))
    return { allowed: false }
  const mutate = request.name === 'write' || request.name === 'edit'
  const permitted =
    request.name === 'ls'
      ? path === cwd
      : (mutate ? writes : [...reads, ...writes]).some((name) => resolve(cwd, name) === path)
  if (!permitted) return { allowed: false, target: target.replaceAll('\\', '/') }
  let current = path
  while (true) {
    try {
      const stat = await lstat(current)
      if (stat.isSymbolicLink() || (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)))
        return { allowed: false }
      if ((await realpath(current)) !== current) return { allowed: false }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (current === cwd) break
    current = dirname(current)
  }
  return { allowed: true, target: target.replaceAll('\\', '/') || '.' }
}

/** A loopback relay observes usage while forwarding only to the selected model route. */
export async function evaluationRelay(
  config: PiEvaluationConfig,
  signal: AbortSignal,
  measurements: RequestMeasurement[],
  limit: () => void,
) {
  const pending = new Set<Promise<void>>()
  const server = createServer((request, response) => {
    const work = (async () => {
      // Preserve the worker's local Qwen capability check through the evaluation
      // relay. Never forward credentials or expose the server's full properties.
      if (request.method === 'GET' && request.url === '/props' && /qwen/i.test(config.model)) {
        const endpoint = new URL(config.endpoint)
        if (
          ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname) &&
          /^\/(v1\/?)?$/.test(endpoint.pathname)
        ) {
          try {
            const upstream = await fetch(new URL('/props', endpoint), {
              signal: AbortSignal.any([signal, AbortSignal.timeout(700)]),
              redirect: 'error',
            })
            if (upstream.ok) {
              const props = await upstream.json()
              response.writeHead(200, { 'Content-Type': 'application/json' })
              response.end(
                JSON.stringify({
                  build_info: !!props.build_info,
                  chat_template: props.chat_template?.includes('enable_thinking')
                    ? 'enable_thinking'
                    : '',
                  default_generation_settings: {
                    params: {
                      reasoning_format: props.default_generation_settings?.params?.reasoning_format,
                    },
                  },
                }),
              )
              return
            }
          } catch {
            // Missing server metadata leaves the SDK's normal defaults intact.
          }
        }
      }
      if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
        response.writeHead(404).end()
        return
      }
      if (measurements.length >= config.maxRequests || signal.aborted) {
        response.writeHead(429, { 'Content-Type': 'application/json' })
        response.end(JSON.stringify({ error: { message: 'Evaluation request budget exhausted.' } }))
        limit()
        return
      }
      const started = performance.now()
      const measurement: RequestMeasurement = { requestBytes: 0, elapsedMs: 0 }
      measurements.push(measurement)
      try {
        const chunks: Buffer[] = []
        for await (const chunk of request) {
          measurement.requestBytes += chunk.length
          if (measurement.requestBytes > 4 * 1024 * 1024) throw new Error('Request too large.')
          chunks.push(Buffer.from(chunk))
        }
        const body = Buffer.concat(chunks)
        const payload = JSON.parse(body.toString('utf8'))
        if (payload.model !== config.model || !Array.isArray(payload.messages))
          throw new Error('Unexpected evaluation model request.')
        const upstream = await fetch(`${config.endpoint}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.apiKey || 'local'}`,
          },
          body,
          signal,
          redirect: 'error',
        })
        measurement.status = upstream.status
        response.writeHead(upstream.status, {
          'Content-Type': upstream.headers.get('content-type') || 'application/json',
        })
        const decoder = new TextDecoder()
        let lineBuffer = ''
        const reader = upstream.body?.getReader()
        try {
          while (reader) {
            const { value: bytes, done } = await reader.read()
            if (done) break
            response.write(bytes)
            lineBuffer += decoder.decode(bytes, { stream: true })
            let newline: number
            while ((newline = lineBuffer.indexOf('\n')) >= 0) {
              const line = lineBuffer.slice(0, newline).trim()
              lineBuffer = lineBuffer.slice(newline + 1)
              if (!line.startsWith('data:') || line.slice(5).trim() === '[DONE]') continue
              try {
                const { usage } = JSON.parse(line.slice(5).trim())
                for (const [source, target] of [
                  ['prompt_tokens', 'promptTokens'],
                  ['completion_tokens', 'completionTokens'],
                  ['total_tokens', 'totalTokens'],
                ] as const)
                  if (Number.isSafeInteger(usage?.[source]) && usage[source] >= 0)
                    measurement[target] = usage[source]
              } catch {
                /* Usage telemetry must not alter the model stream. */
              }
            }
            if (lineBuffer.length > 1024 * 1024) lineBuffer = ''
          }
        } finally {
          reader?.releaseLock()
        }
        response.end()
      } catch {
        measurement.transportFailed = true
        if (!response.headersSent) response.writeHead(502, { 'Content-Type': 'application/json' })
        response.end(JSON.stringify({ error: { message: 'Evaluation model transport failed.' } }))
      } finally {
        measurement.elapsedMs = Math.round(performance.now() - started)
      }
    })()
    pending.add(work)
    void work.finally(() => pending.delete(work))
  })
  await new Promise<void>((accept, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', accept)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing evaluation relay address.')
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    async close() {
      server.closeAllConnections()
      await new Promise<void>((accept, reject) =>
        server.close((error) => (error ? reject(error) : accept())),
      )
      await Promise.allSettled(pending)
    },
  }
}

export async function evaluatePiTask(
  config: PiEvaluationConfig,
  scenario: PiEvaluationScenario,
  repetition: number,
): Promise<PiEvaluationTrial> {
  const started = performance.now()
  const evidence = { proposals: [] as string[] }
  const conversation: {
    question: string
    answer: string
    startedAt: number
    finishedAt: number
  }[] = []
  const result: PiEvaluationTrial = {
    id: scenario.id,
    repetition,
    language: scenario.language,
    category: scenario.category,
    status: 'failure',
    checks: [],
    elapsedMs: 0,
    turns: 0,
    modelAttempts: 0,
    modelFailures: 0,
    requests: [],
    outputs: [],
    toolTrace: [],
    tools: {
      proposed: 0,
      schemaAccepted: 0,
      approved: 0,
      denied: 0,
      notReviewed: 0,
      completed: 0,
      errors: 0,
      repeatedProposals: 0,
    },
  }
  const abort = new AbortController()
  let root: string | undefined
  let relay: Awaited<ReturnType<typeof evaluationRelay>> | undefined
  let context: PiEvaluationContext | undefined
  let runtimeFailed = false
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    root = await realpath(await mkdtemp(join(tmpdir(), 'nawa-pi-evaluation-')))
    const cwd = join(root, 'work')
    const sessionDir = join(root, 'session')
    await mkdir(cwd)
    await mkdir(sessionDir)
    const nonce = `NAWA_${randomUUID().replaceAll('-', '').slice(0, 16)}`
    const fixtures = scenario.fixtures(nonce)
    for (const [path, contents] of Object.entries(fixtures)) {
      const target = resolve(cwd, path)
      if (relative(cwd, target).startsWith('..') || isAbsolute(relative(cwd, target)))
        throw new Error('Invalid evaluation fixture path.')
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, contents)
    }
    const stop = (reason: NonNullable<PiEvaluationContext['stopReason']>) => {
      if (abort.signal.aborted) return
      if (context) context.stopReason = reason
      abort.abort(new Error(reason))
    }
    timeout = setTimeout(() => stop('deadline'), config.timeoutMs)
    relay = await evaluationRelay(config, abort.signal, result.requests, () =>
      stop('request-limit'),
    )
    const model: PiModel = {
      id: config.model,
      api: 'openai-completions',
      baseUrl: relay.baseUrl,
      apiKey: 'evaluation-relay',
      local: true,
      contextWindow: config.contextWindow,
      maxTokens: config.maxTokens,
      maxTokensField: 'max_tokens',
      reasoning: {
        protocol: config.reasoning === 'default' ? 'none' : 'llama-cpp',
        level: config.reasoning,
        supportedLevels: ['off', 'low', 'medium', 'high'],
      },
    }
    context = {
      cwd,
      nonce,
      answers: [],
      approvals: [],
      tools: [],
      stop: () => stop('intentional-stop'),
      async read(path) {
        if (![...Object.keys(fixtures), ...scenario.writes].includes(path))
          throw new Error('Unknown evaluation result path.')
        try {
          return await readFile(join(cwd, path), 'utf8')
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
          throw error
        }
      },
      async run(prompt) {
        result.turns++
        const hostTools = scenario.hostTools?.(context!)
        const hostNames = hostTools?.definitions.map((tool) => tool.name) ?? []
        const turnPrefix = `${result.turns}:`
        let answer = ''
        const startedAt = Date.now()
        await runPiTurn({
          conversation,
          onProposals: (proposals) => evidence.proposals.push(...proposals),
          cwd,
          sessionDir,
          prompt,
          model,
          signal: abort.signal,
          hostTools,
          approve: async (request) => {
            const decision = await approveEvaluationTool(
              cwd,
              request,
              Object.keys(fixtures),
              scenario.writes,
              hostNames,
            )
            context!.approvals.push({
              id: turnPrefix + request.id,
              tool: request.name,
              ...decision,
            })
            result.toolTrace.push({
              tool: request.name,
              phase: 'approval',
              outcome: decision.allowed ? 'approved' : 'declined',
              ...(decision.target ? { target: decision.target } : {}),
            })
            return decision.allowed
          },
          onText: (delta) => {
            answer += delta
            result.firstTextMs ??= Math.round(performance.now() - started)
          },
          onTool: (event) => {
            context!.tools.push({ ...event, id: turnPrefix + event.id })
            if (event.phase === 'end') {
              const outcome = event.cancelled ? 'cancelled' : event.isError ? 'failed' : 'completed'
              const approval = [...context!.approvals]
                .reverse()
                .find(
                  (item) =>
                    item.id === turnPrefix + event.id &&
                    item.tool === event.name &&
                    item.result === undefined,
                )
              if (approval) approval.result = outcome
              result.toolTrace.push({
                tool: event.name,
                phase: 'result',
                outcome,
              })
            }
          },
          onModel: (event) => {
            if (event.phase === 'start') {
              result.modelAttempts++
              answer = ''
            } else if (event.status === 'failed' || event.status === 'incomplete')
              result.modelFailures++
          },
        })
        context!.answers.push(answer)
        conversation.push({ question: prompt, answer, startedAt, finishedAt: Date.now() })
      },
    }
    try {
      await scenario.execute(context)
    } catch {
      runtimeFailed = context.stopReason !== 'intentional-stop'
      if (runtimeFailed) result.error = context.stopReason ?? 'model-runtime-error'
    }
    result.stopReason = context.stopReason
    result.checks = await scenario.checks(context)
    const endEvents = context.tools.filter((event) => event.phase === 'end')
    result.tools = {
      proposed: evidence.proposals.length,
      schemaAccepted: context.approvals.length,
      approved: context.approvals.filter((receipt) => receipt.allowed).length,
      denied: context.approvals.filter((receipt) => !receipt.allowed).length,
      notReviewed: Math.max(0, evidence.proposals.length - context.approvals.length),
      completed: endEvents.filter((event) => !event.isError).length,
      errors: endEvents.filter((event) => event.isError).length,
      repeatedProposals: evidence.proposals.length - new Set(evidence.proposals).size,
    }
    for (const path of scenario.writes) {
      const contents = await context.read(path)
      if (contents !== undefined)
        result.outputs.push({
          path,
          sha256: createHash('sha256').update(contents).digest('hex'),
          bytes: Buffer.byteLength(contents),
        })
    }
    result.status = evaluationStatus(result.checks, runtimeFailed)
  } catch {
    result.status = 'failure'
    result.error ??= 'evaluation-setup-or-check-error'
  } finally {
    clearTimeout(timeout)
    abort.abort()
    try {
      await relay?.close()
    } catch {
      result.status = 'failure'
      result.error = 'evaluation-relay-cleanup-error'
    }
    if (root) {
      try {
        if (
          dirname(root) !== (await realpath(tmpdir())) ||
          !basename(root).startsWith('nawa-pi-evaluation-')
        ) {
          result.status = 'failure'
          result.error = 'unexpected-evaluation-cleanup-path'
        } else await rm(root, { recursive: true, force: true })
      } catch {
        result.status = 'failure'
        result.error = 'evaluation-fixture-cleanup-error'
      }
    }
    result.elapsedMs = Math.round(performance.now() - started)
  }
  return result
}
