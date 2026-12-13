// Modified for Nawa: product branding and upgrade compatibility.
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import { RuntimeSetupService } from '../src/main/runtime-setup/service'
import { LocalModelsService } from '../src/main/local-models/service'
import {
  DEFAULT_CHAT_ASSET,
  DEFAULT_DRAFT_ASSET,
  MODEL_ASSETS,
} from '../src/main/runtime-setup/assets'
import { localModelArguments, localChatLimits } from '../src/shared/local-model-command'

vi.mock('@nawa/electron-utils/legacy-office', () => ({
  findLibreOffice: vi.fn(async () => null),
}))
vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  // These installs use tiny fixture files, independent of the host disk capacity.
  statfs: async () => ({ bavail: 4 * 1024 * 1024, bsize: 4096 }),
}))
const gguf = Buffer.from([71, 71, 85, 70, 3, 0, 0, 0])
const assets = MODEL_ASSETS.map((asset) => ({
  ...asset,
  bytes: gguf.length,
  sha256: createHash('sha256').update(gguf).digest('hex'),
}))
const install = {
  chatModel: true,
  embeddingModel: true,
  runtime: false,
  office: false,
  startModels: false,
  useDefaults: true,
  backend: 'cuda' as const,
}
let directory: string, models: LocalModelsService
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'nawa-runtime-setup-'))
  models = new LocalModelsService(join(directory, 'local-models'))
  const snapshot = await models.inspect(),
    executablePath = join(directory, 'llama-server.exe')
  await writeFile(executablePath, 'placeholder, never executed')
  await models.save({ executablePath, profiles: [] }, snapshot.revision)
})
afterEach(async () => {
  await models.dispose()
  await rm(directory, { recursive: true, force: true })
})
const setup = (fetcher: typeof fetch = async () => new Response(gguf)) =>
  new RuntimeSetupService(directory, models, {
    packaged: true,
    platform: 'win32',
    arch: 'x64',
    ocrAvailable: () => true,
    run: vi.fn(async () => 'version'),
    needsVc: () => false,
    assets,
    fetch: fetcher,
  })

it('installs Nemotron UD-IQ3_XXS with its embedded template and the embedding projector', async () => {
  const service = setup()
  expect((await service.inspect()).offer).toBe(true)
  const result = await service.install(install)
  expect(result.state).toBe('ready')
  expect(result.needsActivation).toBe(true)
  expect(result.profiles).toHaveLength(2)
  const [chat, embedding] = result.profiles
  expect(chat).toMatchObject({
    id: 'nawa-default-nemotron-bolt',
    alias: 'NVIDIA-Nemotron-3.5-Bolt-E4B',
    gpuLayers: 999,
    modelPath: join(
      directory,
      'local-models/defaults-v1/NVIDIA-Nemotron-3.5-Bolt-E4B-UD-IQ3_XXS.gguf',
    ),
  })
  expect(localChatLimits(chat)).toEqual({ contextTokens: 65536, outputTokens: 16384 })
  const args = localModelArguments(chat)
  expect(chat.arguments).toEqual(
    expect.arrayContaining([
      { enabled: true, name: '--jinja', value: '' },
      { enabled: true, name: '--reasoning', value: 'on' },
      { enabled: true, name: '--reasoning-budget', value: '8192' },
      { enabled: true, name: '--reasoning-format', value: 'auto' },
      { enabled: true, name: '--temp', value: '1.0' },
      { enabled: true, name: '--top-p', value: '0.95' },
      { enabled: true, name: '--top-k', value: '0' },
      { enabled: true, name: '--min-p', value: '0.0' },
      { enabled: true, name: '--n-predict', value: '16384' },
      { enabled: true, name: '--batch-size', value: '2048' },
      { enabled: true, name: '--ubatch-size', value: '512' },
      { enabled: true, name: '--flash-attn', value: 'on' },
      { enabled: true, name: '--cache-type-k', value: 'q8_0' },
      { enabled: true, name: '--parallel', value: '1' },
      { enabled: true, name: '--cache-ram', value: '8192' },
      { enabled: true, name: '--cont-batching', value: '' },
      { enabled: true, name: '--no-context-shift', value: '' },
      { enabled: true, name: '--no-mmap', value: '' },
      { enabled: true, name: '--metrics', value: '' },
      { enabled: true, name: '--timeout', value: '600' },
    ]),
  )
  expect(args).not.toContain('--chat-template-file')
  expect(args).not.toContain('--spec-draft-model')
  expect(localModelArguments(embedding)).toContain(
    join(directory, 'local-models/defaults-v1/mmproj-embeddinggemma-2-Q8_0.gguf'),
  )
  expect(chat.autoStart).toBe(false)
  expect(await readFile(join(directory, 'setup/Start-chat.ps1'), 'utf8')).toContain('@runtimeArgs')
  expect(
    JSON.parse(await readFile(join(directory, 'setup/chat.command.json'), 'utf8')).arguments,
  ).toEqual(args)
  const sources = JSON.parse(
    await readFile(join(directory, 'setup/third-party-sources.json'), 'utf8'),
  )
  expect(sources.models).toContainEqual(
    expect.objectContaining({ name: DEFAULT_CHAT_ASSET.name, license: 'OpenMDW-1.1' }),
  )
  // A crash before connection activation offers a finish step on the next launch.
  expect((await setup().inspect()).offer).toBe(true)
  await service.activated()
  expect((await setup().inspect()).offer).toBe(false)
})
it('preserves customized profiles and reuses verified downloads on a retry', async () => {
  const fetcher = vi.fn(async () => new Response(gguf)),
    service = setup(fetcher)
  expect((await service.install(install)).state).toBe('ready')
  let current = await models.inspect()
  const chat = current.config.profiles[0]
  chat.name = 'My customized chat'
  chat.contextSize = 8192
  await models.save(current.config, current.revision)
  fetcher.mockClear()
  const result = await service.install(install)
  expect(result.state).toBe('ready')
  expect(result.profiles[0]).toMatchObject({ name: 'My customized chat', contextSize: 8192 })
  expect(fetcher).not.toHaveBeenCalled()
  current = await models.inspect()
  expect(current.config.profiles).toHaveLength(2)
})
it('downloads the optional DFlash model and toggles its launch arguments on the same chat profile', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response(gguf))
  const service = setup(fetcher)
  const selection = { ...install, embeddingModel: false }
  const enabled = await service.install({ ...selection, draftModel: true })
  expect(enabled.state, enabled.error).toBe('ready')
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    DEFAULT_CHAT_ASSET.url,
    DEFAULT_DRAFT_ASSET.url,
  ])
  const requiredArgs = [
    ['--spec-draft-model', join(directory, 'local-models/defaults-v1', DEFAULT_DRAFT_ASSET.name)],
    ['--spec-type', 'draft-dflash'],
    ['--spec-draft-n-max', '7'],
    ['--spec-draft-ngl', '999'],
  ]
  for (const [name, value] of requiredArgs)
    expect(enabled.profiles[0].arguments).toContainEqual({ enabled: true, name, value })

  fetcher.mockClear()
  const disabled = await service.install({ ...selection, draftModel: false })
  expect(disabled.state, disabled.error).toBe('ready')
  expect(disabled.profiles[0].id).toBe(enabled.profiles[0].id)
  expect(disabled.profiles[0].arguments.some((arg) => arg.name.startsWith('--spec-'))).toBe(false)
  expect(fetcher).not.toHaveBeenCalled()
  expect(existsSync(join(directory, 'local-models/defaults-v1', DEFAULT_DRAFT_ASSET.name))).toBe(
    true,
  )
})
it('offers Nemotron as the setup chat default on upgrade and keeps the saved Gemma profile', async () => {
  await setup().install({ ...install, chatModel: false })
  const current = await models.inspect()
  const legacy = {
    ...current.config.profiles[0],
    id: 'nawa-default-chat',
    kind: 'chat' as const,
    name: 'My Gemma profile',
    alias: 'gemma-4-e4b',
    port: 8083,
    modelPath: join(directory, 'gemma-4-E4B_q4_0-it.gguf'),
    arguments: [],
  }
  await writeFile(legacy.modelPath, gguf)
  await models.save(
    { ...current.config, profiles: [legacy, ...current.config.profiles] },
    current.revision,
  )
  const statePath = join(directory, 'setup/settings-v1.json')
  const prior = JSON.parse(await readFile(statePath, 'utf8'))
  await writeFile(
    statePath,
    JSON.stringify({ ...prior, profileIds: [legacy.id, ...prior.profileIds] }),
  )

  const result = await setup().install({ ...install, embeddingModel: false })
  expect(result.state, result.error).toBe('ready')
  expect(result.activationKinds).toContain('chat')
  const chats = result.profiles.filter((profile) => profile.kind === 'chat')
  expect(chats).toHaveLength(1)
  expect(chats[0].alias).toBe('NVIDIA-Nemotron-3.5-Bolt-E4B')
  expect(chats[0].port).not.toBe(legacy.port)
  const saved = (await models.inspect()).config.profiles.find((profile) => profile.id === legacy.id)
  expect(saved).toMatchObject(legacy)
  const command = JSON.parse(await readFile(join(directory, 'setup/chat.command.json'), 'utf8'))
  expect(command.arguments).toContain(chats[0].modelPath)
})
it('does not publish profiles after a download failure and can dismiss the first-run offer', async () => {
  const service = setup(async () => new Response('missing', { status: 404 }))
  expect((await service.install(install)).state).toBe('failed')
  expect((await models.inspect()).config.profiles).toEqual([])
  await service.dismiss()
  expect((await setup().inspect()).offer).toBe(false)
})
it('rejects arbitrary options and concurrent installations', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const service = setup(async () => {
    await gate
    return new Response(gguf)
  })
  await expect(service.install({ ...install, backend: 'shell-command' })).rejects.toThrow(
    'Choose a chat model',
  )
  const pending = service.install(install)
  await vi.waitFor(async () => expect((await service.inspect()).state).toBe('installing'))
  await expect(service.install(install)).rejects.toThrow('already running')
  release()
  expect((await pending).state).toBe('ready')
})

async function cudaSetup({ devices = true, missingLibraries = false } = {}) {
  const current = await models.inspect()
  const cpu = join(directory, 'local-models/engines/default-b11541-cpu-x64/llama-server.exe')
  await mkdir(join(cpu, '..'), { recursive: true })
  await writeFile(cpu, 'old managed CPU engine')
  await models.save({ ...current.config, executablePath: cpu }, current.revision)
  const engine = new JSZip()
    .file('llama-server.exe', 'CUDA engine')
    .file('ggml-cuda.dll', 'GPU backend')
  const libraries = new JSZip()
    .file('cublas64_12.dll', 'CUDA runtime')
    .file('CUDA-LICENSE.txt', 'NVIDIA notices')
  const buffers = await Promise.all(
    [engine, libraries].map((zip) =>
      zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
    ),
  )
  const packages = buffers.map((bytes, index) => ({
    id: index ? 'cudaRuntime' : 'runtime',
    name: index ? 'cudart.zip' : 'engine.zip',
    url: `https://releases.example.test/${index}.zip`,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }))
  const fetcher = vi.fn(async (url: string | URL | Request) => {
    const index = packages.findIndex((asset) => asset.url === String(url))
    return index < 0
      ? new Response(gguf)
      : index === 1 && missingLibraries
        ? new Response('missing', { status: 404 })
        : new Response(new Uint8Array(buffers[index]))
  })
  const service = new RuntimeSetupService(directory, models, {
    platform: 'win32',
    arch: 'x64',
    ocrAvailable: () => true,
    needsVc: () => false,
    assets,
    engines: () => packages,
    fetch: fetcher,
    run: async (_executable, args) =>
      args.includes('--list-devices')
        ? devices
          ? 'Available devices:\n CUDA0: NVIDIA test GPU'
          : 'Available devices:\n (none)'
        : 'version',
  })
  return { service, fetcher, root: join(directory, 'local-models/engines/default-b11541-cuda-x64') }
}
it('upgrades a managed CPU runtime to CUDA with both verified archives and exports CUDA commands', async () => {
  const { service, root } = await cudaSetup()
  const result = await service.install({ ...install, runtime: true })
  expect(result.state, result.error).toBe('ready')
  expect(await readFile(join(root, 'cublas64_12.dll'), 'utf8')).toBe('CUDA runtime')
  expect(await readFile(join(root, 'CUDA-LICENSE.txt'), 'utf8')).toBe('NVIDIA notices')
  expect((await models.inspect()).config.executablePath).toBe(join(root, 'llama-server.exe'))
  const command = JSON.parse(await readFile(join(directory, 'setup/chat.command.json'), 'utf8'))
  expect(command.executable).toBe(join(root, 'llama-server.exe'))
  expect(command.arguments).toContain(result.profiles[0].modelPath)
  expect(command.arguments).toContain('auto')
})
it('does not publish an incomplete CUDA runtime when its redistributable download fails', async () => {
  const { service, root } = await cudaSetup({ missingLibraries: true })
  expect((await service.install({ ...install, runtime: true })).state).toBe('failed')
  await expect(readFile(join(root, 'llama-server.exe'))).rejects.toThrow('ENOENT')
  expect((await models.inspect()).config.profiles).toEqual([])
})
it('reports missing CUDA devices before downloading models instead of silently using the CPU', async () => {
  const { service, fetcher } = await cudaSetup({ devices: false })
  expect(await service.install({ ...install, runtime: true })).toMatchObject({
    state: 'failed',
    error: expect.stringContaining('NVIDIA GPU'),
  })
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect((await models.inspect()).config.profiles).toEqual([])
})

it.each([
  ['chat', true, false, ['chat']],
  ['embedding', false, true, ['embedding', 'projector']],
] as const)(
  'downloads and configures only the selected %s model',
  async (kind, chatModel, embeddingModel, ids) => {
    const fetcher = vi.fn(async () => new Response(gguf))
    const result = await setup(fetcher).install({ ...install, chatModel, embeddingModel })
    expect(result.state, result.error).toBe('ready')
    expect(result.profiles.map((profile) => profile.kind)).toEqual([kind])
    expect(result.activationKinds).toEqual([kind])
    expect(fetcher).toHaveBeenCalledTimes(ids.length)
    for (const asset of assets) {
      expect(existsSync(join(directory, 'local-models/defaults-v1', asset.name))).toBe(
        ids.includes(asset.id as never),
      )
    }
    const other = kind === 'chat' ? 'embedding' : 'chat'
    expect(existsSync(join(directory, 'setup', `${other}.command.json`))).toBe(false)
  },
)

it('downloads model files without llama.cpp, CUDA validation, VC installation or autostart', async () => {
  const current = await models.inspect()
  await models.save({ ...current.config, executablePath: '' }, current.revision)
  const fetcher = vi.fn(async () => new Response(gguf)),
    run = vi.fn(async () => 'version')
  const service = new RuntimeSetupService(directory, models, {
    platform: 'win32',
    arch: 'x64',
    ocrAvailable: () => true,
    needsVc: () => true,
    assets,
    fetch: fetcher,
    run,
  })
  const result = await service.install({ ...install, chatModel: false, startModels: true })
  expect(result.state, result.error).toBe('ready')
  expect(result.runtime).toBeNull()
  expect(result.needsActivation).toBe(false)
  expect(result.profiles).toHaveLength(1)
  expect(result.profiles[0]).toMatchObject({ kind: 'embedding', autoStart: false })
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(run).not.toHaveBeenCalled()
})

it('downloads llama.cpp alone without downloading weights or creating model profiles', async () => {
  const { service, fetcher, root } = await cudaSetup()
  const result = await service.install({
    ...install,
    chatModel: false,
    embeddingModel: false,
    runtime: true,
  })
  expect(result.state, result.error).toBe('ready')
  expect(result.runtime).toBe(join(root, 'llama-server.exe'))
  expect(result.profiles).toEqual([])
  expect(result.needsActivation).toBe(false)
  expect(fetcher).toHaveBeenCalledTimes(2)
  for (const asset of assets)
    expect(existsSync(join(directory, 'local-models/defaults-v1', asset.name))).toBe(false)
})

it('preserves an existing CPU runtime when downloading only an embedding model', async () => {
  const { service, fetcher } = await cudaSetup()
  const before = (await models.inspect()).config.executablePath
  const result = await service.install({ ...install, chatModel: false, runtime: false })
  expect(result.state, result.error).toBe('ready')
  expect((await models.inspect()).config.executablePath).toBe(before)
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(result.profiles[0].kind).toBe('embedding')
})

it('tracks pending activation separately and preserves the first model when adding the second', async () => {
  const service = setup()
  await service.install({ ...install, embeddingModel: false })
  const current = await models.inspect()
  current.config.profiles[0].name = 'Keep this chat configuration'
  await models.save(current.config, current.revision)
  const result = await service.install({ ...install, chatModel: false })
  expect(result.profiles).toHaveLength(2)
  expect(result.profiles.find((profile) => profile.kind === 'chat')?.name).toBe(
    'Keep this chat configuration',
  )
  expect(result.activationKinds).toEqual(['chat', 'embedding'])
  await service.activated(['embedding'])
  expect((await setup().inspect()).activationKinds).toEqual(['chat'])
  await service.activated(['chat'])
  expect((await setup().inspect()).needsActivation).toBe(false)
  await expect(service.activated(['other'])).rejects.toThrow('valid model roles')
})
