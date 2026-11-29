// Modified for Nawa: real OS-protected credentials across independent Electron launches.
import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launchShell, closeAndSaveVideo } from './helpers'

test('protected provider/profile/media/search keys survive restart and stay out of public settings', async () => {
  test.setTimeout(150_000)
  const secrets = Object.fromEntries(
    ['provider', 'profile', 'media', 'search'].map((name) => [
      name,
      `acceptance-${name}-${randomUUID()}`,
    ]),
  )
  const received: string[] = []
  const server = createServer((request, response) => {
    received.push(String(request.headers.authorization ?? ''))
    request.resume()
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.end(
      'data: {"choices":[{"index":0,"delta":{"content":"Credential restart accepted"},"finish_reason":null}]}\n\ndata: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    )
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address() as { port: number }
  const baseUrl = `http://127.0.0.1:${address.port}/v1`
  let launched = await launchShell({ onboardingSeen: true, videoDir: 'credential-first-launch' })
  let closed = false
  try {
    expect(
      await launched.app.evaluate(({ safeStorage }) => safeStorage.isEncryptionAvailable()),
    ).toBe(true)
    await launched.page.evaluate(
      async ({ baseUrl, secrets }) => {
        const settings = await window.aiOffice.getAiSettings()
        settings.provider = 'custom'
        settings.providers.custom = {
          apiKey: secrets.provider!,
          model: 'acceptance-local',
          baseUrl,
        }
        settings.chatModels = [
          {
            id: 'restart-profile',
            name: 'Restart profile',
            provider: 'custom',
            config: { apiKey: secrets.profile!, model: 'acceptance-profile', baseUrl },
          },
        ]
        settings.defaultChatModelId = 'restart-profile'
        settings.media.providers.openai.apiKey = secrets.media!
        settings.search.providers.tavily.apiKey = secrets.search!
        await window.aiOffice.setAiSettings(settings)
        const publicView = await window.aiOffice.getAiSettings()
        publicView.providers.custom.model = 'acceptance-local-updated'
        await window.aiOffice.setAiSettings(publicView)
      },
      { baseUrl, secrets },
    )
    const settingsPath = join(launched.userDataDir, 'ai-settings.json')
    const before = await readFile(settingsPath, 'utf8')
    for (const secret of Object.values(secrets)) expect(before.includes(secret)).toBe(false)
    expect(before).toContain('nawa-safe:v1:')
    const profile = launched.userDataDir
    await closeAndSaveVideo(launched, 'credential-first-launch')
    closed = true
    launched = await launchShell({ userDataDir: profile, videoDir: 'credential-second-launch' })
    closed = false
    const publicView = await launched.page.evaluate(() => window.aiOffice.getAiSettings())
    expect(publicView.providers.custom.apiKey).toBe('nawa:stored-api-key:v1')
    expect(publicView.defaultChatModelId).toBe('restart-profile')
    expect(publicView.chatModels?.[0]?.config.apiKey).toBe('nawa:stored-api-key:v1')
    expect(publicView.media.providers.openai.apiKey).toBe('nawa:stored-api-key:v1')
    expect(publicView.search.providers.tavily.apiKey).toBe('nawa:stored-api-key:v1')
    for (const secret of Object.values(secrets))
      expect(JSON.stringify(publicView).includes(secret)).toBe(false)
    // The main process decrypts all fields using the actual OS backend after a full process restart.
    const protectedDisk = JSON.parse(await readFile(settingsPath, 'utf8'))
    const restored = await launched.app.evaluate(
      ({ safeStorage }, expected) => {
        return expected.encrypted.map(
          (value: string, index: number) =>
            value.startsWith('nawa-safe:v1:') &&
            safeStorage.decryptString(
              Buffer.from(value.slice('nawa-safe:v1:'.length), 'base64'),
            ) === expected.secrets[index],
        )
      },
      {
        encrypted: [
          protectedDisk.providers.custom.apiKey,
          protectedDisk.chatModels[0].config.apiKey,
          protectedDisk.media.providers.openai.apiKey,
          protectedDisk.search.providers.tavily.apiKey,
        ],
        secrets: [secrets.provider, secrets.profile, secrets.media, secrets.search],
      },
    )
    expect(restored).toEqual([true, true, true, true])
    const streams = await launched.page.evaluate(async () => {
      const settings = await window.aiOffice.getAiSettings()
      const chunks: { type: string; error?: string }[] = []
      const off = window.aiOffice.onAiStreamChunk((chunk) => chunks.push(chunk))
      try {
        for (const selectedChatModelId of [undefined, 'restart-profile']) {
          await window.aiOffice.aiStream({
            requestId: crypto.randomUUID(),
            settings: { ...settings, selectedChatModelId },
            system: 'Acceptance test',
            messages: [{ role: 'user', text: 'Reply with a short acceptance receipt.' }],
            tools: [],
            maxTokens: 64,
          })
        }
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            clearInterval(timer)
            reject(new Error('Credential test streams timed out'))
          }, 15_000)
          const timer = setInterval(() => {
            if (chunks.filter((item) => item.type === 'done').length < 2) return
            clearInterval(timer)
            clearTimeout(timeout)
            resolve()
          }, 20)
        })
        return {
          done: chunks.filter((item) => item.type === 'done').length,
          errors: chunks.filter((item) => item.type === 'error').map((item) => item.error),
        }
      } finally {
        off()
      }
    })
    expect(streams).toEqual({ done: 2, errors: [] })
    expect(received).toEqual([`Bearer ${secrets.profile}`, `Bearer ${secrets.profile}`])
    for (const secret of Object.values(secrets))
      expect((await readFile(settingsPath, 'utf8')).includes(secret)).toBe(false)
  } finally {
    if (!closed) await closeAndSaveVideo(launched, 'credential-restart-final')
    await new Promise<void>((done) => server.close(() => done()))
  }
})
