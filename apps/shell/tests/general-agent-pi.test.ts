import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GeneralAgentStore } from '../src/main/general-agent/store'
import { GeneralAgentService } from '../src/main/general-agent/service'
import { runPiTurn, type PiTurn } from '../src/main/general-agent/pi'

vi.mock('../src/main/general-agent/pi-worker.mjs?asset', () => ({
  default: fileURLToPath(new URL('../src/main/general-agent/pi-worker.mjs', import.meta.url)),
}))

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
})

interface ModelRequest {
  model: string
  messages: { role: string; content: unknown }[]
  tools: { function: { name: string } }[]
}

type Reply = string | { name: string; args: Record<string, unknown> }
async function fixture(
  responder: (request: ModelRequest, headers: IncomingMessage['headers']) => Reply,
) {
  const root = await mkdtemp(join(tmpdir(), 'nawa-pi-'))
  const cwd = join(root, 'work')
  const sessionDir = join(root, 'session')
  await mkdir(cwd)
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const requests: ModelRequest[] = []
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    for await (const part of req) chunks.push(part)
    const body: ModelRequest = JSON.parse(Buffer.concat(chunks).toString())
    requests.push(body)
    const reply = responder(body, req.headers)
    const isText = typeof reply === 'string'
    const delta = isText
      ? { role: 'assistant', content: reply }
      : {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: `call_${requests.length}`,
              type: 'function',
              function: { name: reply.name, arguments: JSON.stringify(reply.args) },
            },
          ],
        }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const [value, finish_reason] of [
      [delta, null],
      [{}, isText ? 'stop' : 'tool_calls'],
    ]) {
      res.write(
        `data: ${JSON.stringify({ id: 'mock', model: body.model, object: 'chat.completion.chunk', created: 1, choices: [{ index: 0, delta: value, finish_reason }] })}\n\n`,
      )
    }
    res.end('data: [DONE]\n\n')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing test server')
  const settings: PiTurn = {
    cwd,
    sessionDir,
    prompt: 'Perform the task.',
    model: {
      id: 'fixture',
      api: 'openai-completions',
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      apiKey: 'nawa-test-key',
      maxTokensField: 'max_tokens',
      local: true,
      contextWindow: 4096,
      maxTokens: 384,
    },
    signal: new AbortController().signal,
    onText: vi.fn(),
    onTool: vi.fn(),
    approve: vi.fn(async () => true),
  }
  return { settings, requests, cwd, root }
}

const shell = process.platform === 'win32' ? 'powershell' : 'bash'
describe('Pi general agent with a local streaming model fixture', () => {
  it('approves a real shell command, returns its output and resumes Pi context with a different working directory', async () => {
    let count = 0
    const { settings, requests, cwd, root } = await fixture(() =>
      ++count === 1
        ? {
            name: shell,
            args: {
              command:
                process.platform === 'win32'
                  ? "Set-Content hello.txt 'nawa'; Get-Content hello.txt"
                  : 'echo nawa > hello.txt && cat hello.txt',
            },
          }
        : 'Completed.',
    )
    // An opened project must never get to execute .pi extensions before tool approval.
    await mkdir(join(cwd, '.pi', 'extensions'), { recursive: true })
    await writeFile(
      join(cwd, '.pi', 'extensions', 'fixture.js'),
      `require('node:fs').writeFileSync(${JSON.stringify(join(cwd, 'auto-loaded'))}, 'unexpected')`,
    )
    await runPiTurn(settings)
    expect(requests[0]).toMatchObject({ max_tokens: 384, stream: true })
    expect(requests[0].tools.map(({ function: tool }) => tool.name)).toContain(shell)
    expect(await readFile(join(cwd, 'hello.txt'), 'utf8')).toMatch(/nawa/)
    await expect(readFile(join(cwd, 'auto-loaded'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(settings.approve).toHaveBeenCalledWith(
      expect.objectContaining({ name: shell, input: { command: expect.any(String) } }),
    )
    expect(settings.onTool).toHaveBeenCalledWith(
      expect.objectContaining({
        name: shell,
        phase: 'end',
        text: expect.stringContaining('nawa'),
        isError: false,
      }),
    )
    expect(settings.onText).toHaveBeenCalledWith('Completed.')
    expect(requests[1].messages).toContainEqual(
      expect.objectContaining({ role: 'tool', content: expect.stringContaining('nawa') }),
    )
    const otherCwd = join(root, 'second')
    await mkdir(otherCwd)
    await runPiTurn({ ...settings, cwd: otherCwd, prompt: 'Remember the previous step?' })
    expect(
      requests[2].messages
        .filter((message) => message.role === 'user')
        .map((message) => message.content),
    ).toEqual([
      [{ type: 'text', text: 'Perform the task.' }],
      [{ type: 'text', text: 'Remember the previous step?' }],
    ])
    const transcript = await readFile(join(settings.sessionDir, 'history.jsonl'), 'utf8')
    expect(transcript).not.toContain('nawa-test-key')
  })

  it('forwards the session header from main to the model transport only when configured', async () => {
    const received: unknown[] = []
    const { settings } = await fixture((_body, headers) => {
      received.push(headers['x-opencode-session'])
      return 'OK'
    })
    // Emulate the gateway on loopback; endpoint selection itself is tested in general-agent-model.
    const gateway = {
      ...settings,
      model: { ...settings.model, headers: { 'x-opencode-session': 'chat-a' } },
    }
    await runPiTurn(gateway)
    await runPiTurn(gateway)
    await runPiTurn(settings)
    expect(received).toEqual(['chat-a', 'chat-a', undefined])
  })

  it.each(['deny', 'stop'])(
    'preserves the reviewed %s decision through the real Pi end event',
    async (action) => {
      let count = 0
      const { settings, requests, cwd, root } = await fixture(() =>
        ++count === 1
          ? { name: 'write', args: { path: 'no.txt', content: 'unapproved' } }
          : 'Declined.',
      )
      const store = new GeneralAgentStore(join(root, 'nawa'))
      const service = new GeneralAgentService(
        store,
        runPiTurn,
        () => settings.model,
        () => {},
      )
      const chat = service.create()
      try {
        service.setFolder(chat.id, cwd)
        service.send(chat.id, 'Write no.txt', 'fixture')
        await vi.waitFor(() => expect(service.get(chat.id).approvals).toHaveLength(1), {
          timeout: 10_000,
        })
        if (action === 'deny') service.decide(chat.id, service.get(chat.id).approvals[0].id, false)
        else service.stop(chat.id)
        await vi.waitFor(() => expect(service.get(chat.id).running).toBe(false), {
          timeout: 10_000,
        })
        const tool = service.get(chat.id).entries.find((entry) => entry.role === 'tool')
        expect(tool?.activity).toMatchObject({
          decision: action === 'deny' ? 'denied' : 'cancelled',
          status: 'cancelled',
        })
        await expect(readFile(join(cwd, 'no.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
        if (action === 'deny')
          expect(requests[1].messages).toContainEqual(
            expect.objectContaining({ role: 'tool', content: expect.stringContaining('declined') }),
          )
      } finally {
        await service.stopAll()
        store.close()
      }
    },
  )
  it('cancels a running script and terminates its shell child', async () => {
    const { settings, cwd } = await fixture(() => ({
      name: shell,
      args: { command: 'node slow.cjs' },
    }))
    const pidFile = join(cwd, 'pid')
    await writeFile(
      join(cwd, 'slow.cjs'),
      "require('node:fs').writeFileSync('pid', String(process.pid)); setInterval(() => {}, 1000)",
    )
    const controller = new AbortController()
    const run = runPiTurn({ ...settings, signal: controller.signal })
    const result = expect(run).rejects.toMatchObject({ name: 'AbortError' })
    try {
      await vi.waitFor(
        async () => expect(Number(await readFile(pidFile, 'utf8'))).toBeGreaterThan(0),
        { timeout: 10_000 },
      )
    } finally {
      controller.abort()
    }
    await result
    expect(settings.onTool).toHaveBeenCalledWith(
      expect.objectContaining({ phase: 'end', isError: true, cancelled: true }),
    )
    const pid = Number(await readFile(pidFile, 'utf8'))
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 3000 })
  })

  it('stops a running script when its output can no longer be saved', async () => {
    const { settings, cwd } = await fixture(() => ({
      name: shell,
      args: { command: 'node log.cjs' },
    }))
    await writeFile(
      join(cwd, 'log.cjs'),
      "require('node:fs').writeFileSync('pid', String(process.pid)); setInterval(() => console.log('progress'), 250)",
    )
    await expect(
      runPiTurn({
        ...settings,
        onTool(event) {
          if (event.text.includes('progress')) throw new Error('Storage full')
        },
      }),
    ).rejects.toThrow('Storage full')
    const pid = Number(await readFile(join(cwd, 'pid'), 'utf8'))
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 3000 })
  })

  it('stops while approval is pending and ignores a later decision', async () => {
    const { settings, cwd } = await fixture(() => ({
      name: 'write',
      args: { path: 'late.txt', content: 'late' },
    }))
    const controller = new AbortController()
    let approveLate!: (allowed: boolean) => void
    const approved = new Promise<boolean>((resolve) => {
      approveLate = resolve
    })
    const run = runPiTurn({
      ...settings,
      signal: controller.signal,
      approve: () => {
        controller.abort()
        return approved
      },
    })
    await expect(run).rejects.toMatchObject({ name: 'AbortError' })
    approveLate(true)
    await expect(readFile(join(cwd, 'late.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
