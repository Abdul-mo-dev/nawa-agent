import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell, SHELL_DIR, type LaunchedApp } from './helpers'

test('Nawa supplies chat history to fresh harness tasks and keeps MCP calls behind approval', () =>
  runScenario(false))
test('A desktop task can observe, act and observe again with one explicit grant', () =>
  runScenario(true))

test('DeskDive routes one reviewed task through the harness and omits screen content from history', () =>
  runScenario(true, true))

test('Agents opens a Computer Use chat restricted to computer engines', () =>
  runScenario(true, false, 'standalone'))
test('General Agent delegates to a vision specialist with one desktop grant and private results', () =>
  runScenario(true, true, 'vision'))
test('General Agent can share its current model and computer session with a specialist', () =>
  runScenario(true, false, 'shared'))

async function runScenario(
  desktop: boolean,
  deskDive = false,
  mode?: 'standalone' | 'vision' | 'shared',
) {
  const delegated = mode === 'vision' || mode === 'shared'
  const offset = delegated ? 1 : 0
  const userDataDir = test.info().outputPath('profile')
  const directory = join(userDataDir, 'general-agent')
  const pid = join(directory, 'started.txt')
  await mkdir(directory, { recursive: true })
  await writeFile(
    join(directory, 'mcp.json'),
    JSON.stringify({
      mcpServers: {
        ...(mode && { unrelated_private: { command: process.execPath, args: ['--version'] } }),
        sample: {
          command: process.execPath,
          args: [
            join(
              SHELL_DIR,
              'tests/fixtures',
              deskDive ? 'deskdive-mcp.cjs' : 'general-agent-echo-mcp.cjs',
            ),
          ],
          env: {
            NAWA_FIXTURE_PID_FILE: pid,
            ...(deskDive && { LOG: join(directory, 'calls.txt') }),
            TEST_SUFFIX: ' RECEIPT_ONLY_473',
            ...(desktop && { NAWA_FIXTURE_COMPUTER: '1' }),
          },
          ...(desktop && {
            scope: 'task',
            desktop: true,
            computer: {
              engine: deskDive ? 'deskdive' : 'cua',
              limit: 3,
              apps: deskDive ? [] : [process.execPath],
              background: !deskDive,
              skill: deskDive,
            },
          }),
        },
      },
    }),
  )

  const requests: {
    model: string
    messages: { role: string; content: unknown }[]
    tools: { function: { name: string } }[]
  }[] = []
  const model = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString())
    requests.push(body)
    const step = requests.length - offset
    const tool =
      step === 0
        ? 'delegate_task'
        : step === 1
          ? 'mcp_list_tools'
          : step <= (desktop ? 4 : 2)
            ? 'mcp_call_tool'
            : undefined
    const args =
      step === 0
        ? {
            role: 'computer',
            task: 'Observe, act once, and verify.',
            context: 'PRIVATE_CONTEXT_45',
          }
        : step === 1
          ? { server: 'sample' }
          : deskDive
            ? {
                server: 'sample',
                tool: step === 3 ? 'desktop_act' : 'desktop_observe',
                arguments: step === 3 ? { action: { text: 'demo' } } : {},
              }
            : desktop
              ? {
                  server: 'sample',
                  tool: step === 3 ? 'click' : 'get_window_state',
                  arguments: {
                    pid: 42,
                    window_id: 87,
                    message: 'fixture-screen-' + step,
                  },
                }
              : { server: 'sample', tool: 'echo', arguments: { message: 'task_only_473' } }
    const delta = tool
      ? {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'fixture_' + step,
              type: 'function',
              function: { name: tool, arguments: JSON.stringify(args) },
            },
          ],
        }
      : {
          role: 'assistant',
          content:
            step === 3
              ? 'Visible answer 924.'
              : delegated && step === 5
                ? 'Verified result 722'
                : 'Done.',
        }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const [update, reason] of [
      [delta, null],
      [{}, tool ? 'tool_calls' : 'stop'],
    ]) {
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'fixture',
            object: 'chat.completion.chunk',
            created: 1,
            model: body.model,
            choices: [{ index: 0, delta: update, finish_reason: reason }],
          }) +
          '\n\n',
      )
    }
    res.end('data: [DONE]\n\n')
  })
  let launched: LaunchedApp | undefined
  try {
    await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve))
    const address = model.address()
    if (!address || typeof address === 'string') throw Error('Missing fixture port')
    launched = await launchShell({
      onboardingSeen: true,
      userDataDir,
      videoDir: 'general-agent-conversation',
    })
    const { page, app } = launched
    const escapeRegistered = () =>
      app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Escape'))
    if (desktop) expect(await escapeRegistered()).toBe(false)
    let id = await page.evaluate(
      async ({ baseUrl, mode }) => {
        const settings = await window.aiOffice.getAiSettings()
        settings.chatModels = [
          {
            id: 'pi-loopback',
            name: 'Test model',
            provider: 'custom',
            config: {
              apiKey: '',
              model: 'pi-fixture',
              baseUrl,
              policy: { vision: mode !== 'vision' },
            },
          },
          {
            id: 'eyes',
            name: 'Vision profile',
            provider: 'custom',
            config: { apiKey: '', model: 'vision-fixture', baseUrl, policy: { vision: true } },
          },
        ]
        settings.defaultChatModelId = 'pi-loopback'
        await window.aiOffice.setAiSettings(settings)
        return mode === 'standalone' || mode === 'vision'
          ? ''
          : (await window.nawaGeneralAgent.create()).id
      },
      { baseUrl: 'http://127.0.0.1:' + address.port + '/v1', mode },
    )
    const get = () => page.evaluate((id) => window.nawaGeneralAgent.get(id), id)
    const send = (id: string, prompt: string) =>
      page.evaluate(({ id, prompt }) => window.nawaGeneralAgent.send(id, prompt, 'pi-loopback'), {
        id,
        prompt,
      })
    const prompt = desktop
      ? 'Observe the fixture desktop, act once and check the result.'
      : 'Run the sample echo operation.'
    if (mode === 'standalone' || mode === 'vision') {
      await page.getByTestId('shell-destination-agents').click()
      if (mode === 'standalone') await page.getByTestId('computer-specialist-card').click()
      else {
        await page
          .locator('.ex-home-agent-cards')
          .getByRole('button', { name: /General agent/i })
          .click()
        await page.getByRole('button', { name: 'More chat options' }).click()
        await page.getByRole('menuitem', { name: 'Agent settings' }).click()
        const picker = page.getByLabel('Computer specialist model', { exact: true })
        await expect(picker).toBeVisible()
        await picker.selectOption('eyes')
        await expect(picker).toHaveValue('eyes')
        await page
          .getByRole('dialog', { name: 'Agent settings' })
          .getByRole('button', { name: 'Close' })
          .click()
      }
      await page.getByRole('textbox', { name: 'Message Nawa', exact: true }).fill(prompt)
      await page.getByRole('button', { name: 'Send message', exact: true }).click()
      const current = () =>
        page.evaluate(
          async () =>
            (await window.nawaGeneralAgent.list()).find((c) => c.runState === 'waiting')?.id,
        )
      await expect.poll(current, { timeout: 15000 }).toBeTruthy()
      id = (await current())!
      if (mode === 'standalone') expect((await get()).builtinRole).toBe('computer')
    } else await send(id, prompt)
    for (const tool of [
      ...(delegated ? ['delegate_task'] : []),
      'mcp_list_tools',
      'mcp_call_tool',
    ]) {
      await expect
        .poll(
          async () => {
            const chat = await get()
            return chat.running
              ? (chat.approvals[0]?.tool ?? `Pending after ${requests.length} model requests`)
              : chat.entries.at(-1)?.text
          },
          { timeout: 45000 },
        )
        .toBe(tool)
      expect(requests.at(-1)?.tools.map((t) => t.function.name)).toContain(tool)
      if (tool === 'mcp_list_tools') expect(existsSync(pid)).toBe(false)
      else if (tool === 'mcp_call_tool')
        expect(JSON.stringify(requests[1 + offset].messages)).toContain(
          deskDive ? 'desktop_observe' : desktop ? 'get_window_state' : 'Echo message',
        )
      const approval = (await get()).approvals[0]
      const grant = desktop && tool === 'mcp_call_tool'
      if (grant) {
        expect((await get()).computerProgress).toMatchObject({
          server: 'sample',
          tool: deskDive ? 'desktop_observe' : 'get_window_state',
          ...(!deskDive && { windowId: 87 }),
        })
        expect(approval.desktopAccess).toMatchObject({ server: 'sample', limit: 3 })
        expect(approval.desktopAccess?.shortcut).toBe('Esc')
        expect(!!approval.foreground).toBe(deskDive)
        expect(await escapeRegistered()).toBe(true)
      }
      await page.evaluate(
        ({ id, approval, grant }) =>
          window.nawaGeneralAgent.decide(id, approval.id, true, grant ? 'computer' : false),
        { id, approval, grant },
      )
    }
    await expect.poll(async () => (await get()).running).toBe(false)
    if (desktop) {
      const chat = await get()
      expect(chat.desktopControl).toBeUndefined()
      await expect.poll(escapeRegistered).toBe(false)
      expect(chat.entries.filter((e) => e.activity?.computerGrant === 'reused')).toHaveLength(2)
      expect(JSON.stringify(chat.entries)).not.toContain('fixture-screen-')
      expect(JSON.stringify(chat.entries)).not.toContain('data:image/')
      if (mode) {
        const child = requests[offset]
        expect(JSON.stringify(child.tools)).not.toContain('unrelated_private')
        expect(JSON.stringify(child.messages)).toContain('Computer Use Specialist')
        for (const forbidden of ['delegate_task', 'powershell', 'bash', 'read', 'write', 'edit'])
          expect(child.tools.map((t) => t.function.name)).not.toContain(forbidden)
        expect(child.model).toBe(mode === 'vision' ? 'vision-fixture' : 'pi-fixture')
        if (delegated) {
          expect(child.tools.map((t) => t.function.name).sort()).toEqual([
            'mcp_call_tool',
            'mcp_list_tools',
            'mcp_read_result',
            'mcp_search_result',
          ])
          expect(requests.at(-1)?.model).toBe('pi-fixture')
          expect(JSON.stringify(requests.at(-1)?.messages)).toContain('Verified result 722')
          expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain('fixture-screen-')
          expect(JSON.stringify(chat.entries)).not.toContain('PRIVATE_CONTEXT_45')
          expect(chat.entries.at(-1)?.text).toBe('Done.')
        }
      }
      for (const step of [2, 3, 4]) {
        const messages = requests[step + offset].messages
        const receipt = messages.filter((m) => m.role === 'tool').at(-1)
        expect(JSON.stringify(receipt)).toContain('fixture-screen-' + step)
        if (deskDive && step !== 3)
          expect(JSON.stringify(messages.at(-1))).toContain('data:image/jpeg;base64,')
      }
      return
    }
    const receipt = requests[2].messages.at(-1)
    expect(receipt?.role).toBe('tool')
    expect(JSON.stringify(receipt?.content)).toContain('task_only_473')
    expect(JSON.stringify(requests[2])).not.toContain('RECEIPT_ONLY_473')
    expect((await get()).entries.at(-1)?.text).toBe('Visible answer 924.')
    await send(id, 'What was the last answer?')
    await expect.poll(async () => (await get()).running).toBe(false)
    expect(requests[3].messages.filter((m) => m.role === 'assistant')).toHaveLength(1)
    expect(JSON.stringify(requests[3].messages)).toContain('Visible answer 924.')
    expect(JSON.stringify(requests[3].messages)).not.toContain('task_only_473')
    expect(requests[3].messages.some((m) => m.role === 'tool')).toBe(false)
    expect(existsSync(join(directory, 'sessions', id, 'history.jsonl'))).toBe(false)
    const other = await page.evaluate(async () => (await window.nawaGeneralAgent.create()).id)
    await send(other, 'Start a separate conversation.')
    await expect
      .poll(() =>
        page.evaluate(async (id) => (await window.nawaGeneralAgent.get(id)).running, other),
      )
      .toBe(false)
    expect(JSON.stringify(requests[4].messages)).not.toContain('Visible answer 924.')
  } finally {
    model.closeAllConnections()
    await new Promise<void>((resolve) => model.close(() => resolve()))
    if (launched)
      await closeAndSaveVideo(
        launched,
        deskDive ? 'deskdive-control' : desktop ? 'desktop-control' : 'general-agent-conversation',
      )
  }
}
