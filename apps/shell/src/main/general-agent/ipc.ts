import {
  app,
  safeStorage,
  globalShortcut,
  dialog,
  ipcMain,
  shell,
  type BrowserWindow,
  type WebContents,
} from 'electron'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readDesktopAiSettings } from '@nawa/electron-utils/desktop-ai-ipc'
import { decodeResourceSelection } from '../../shared/resource-selection'
import { GENERAL_AGENT_CHANGED, GENERAL_AGENT_CHANNEL } from '../../shared/general-agent-api'
import { prepareAgentMcpConfig } from './mcp-config'
import { McpManagement } from './mcp-management'
import { sweepMcpResults } from './mcp-results'
import { generalAgentModel } from './model'
import { GeneralAgentService } from './service'
import { GeneralAgentStore } from './store'
import { conversationDatabasePath } from '../conversations/database'
import { applicationRunCoordinator } from '../agents/run-coordinator'
import type { ScopedHostTools } from '../agents/selected-resource-tools'
import type { ResourceSelection } from '../../shared/resource-selection'
import type { AgentHistoryQuery } from '../../shared/general-agent-api'
import { decodeAgentTaskOptions } from '../../shared/general-agent-context'
import { prepareGeneralAgentContext } from './task-context'
import { ChatSkillsStore } from '../chat-skills-store'
import { createScopedReadTools } from './approval-policy'
import { GeneralAgentResults } from './output-results'
import type { ArtifactCheckOptions } from './output-checks'
import type { AgentConnections } from '../connections/types'
import { ConnectionError } from '../connections/errors'
import { decodeMcpAccess } from '../../shared/specialist'
import { allowedTool } from '../../shared/agent-capabilities'
import { fileEngines } from './file-engines'
import { FileTestSession } from './file-test'

/** No HTTP bridge or editor preload exposes this capability. */
export function registerGeneralAgentIpc(
  getWindow: () => BrowserWindow | null,
  authorizeWorkspaceFolder?: (folder: string) => Promise<string>,
  authorizeResource?: (path: string, kind: 'file' | 'directory') => Promise<void>,
  selectedTools?: (selection: ResourceSelection, signal: AbortSignal) => ScopedHostTools,
  artifactChecks: ArtifactCheckOptions & {
    listOpen?: () => Promise<readonly { filePath?: string }[]>
  } = {},
  connections?: AgentConnections,
  isSettingsSender?: (sender: WebContents) => boolean,
) {
  const shellUrl = new URL(
    (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) ||
      pathToFileURL(join(__dirname, '../renderer/index.html')).href,
  )
  shellUrl.hash = ''
  let service: GeneralAgentService | undefined
  let results: GeneralAgentResults | undefined
  let owner: WebContents | undefined
  let ownerDocument = 0
  const fileTest = new FileTestSession(artifactChecks.cli)
  let management: McpManagement | undefined
  const directory = () => join(app.getPath('userData'), 'general-agent')
  const stopKey = 'Escape'
  let stopKeyActive = false
  const stopComputer = async () => {
    const runtime = management?.runtime
    if (!runtime) return
    const chats = new Set(runtime.computerStatus().flatMap((name) => runtime.owners(name)))
    try {
      for (const chat of chats) service?.stop(chat)
    } finally {
      await runtime.stopComputer()
    }
  }
  const syncShortcut = () => {
    const servers = management?.runtime.computerStatus() ?? []
    try {
      if (servers.length && !stopKeyActive && !shutdownRequested)
        stopKeyActive = globalShortcut.register(stopKey, () => {
          void stopComputer().catch(console.error)
        })
      else if ((!servers.length || shutdownRequested) && stopKeyActive) {
        globalShortcut.unregister(stopKey)
        stopKeyActive = false
      }
    } catch {
      // Global shortcuts can be unavailable on some desktops. The chat control remains available.
    }
    return {
      servers,
      ...(stopKeyActive && {
        shortcut: 'Esc',
      }),
    }
  }
  const mcp = () => {
    if (management) return management
    management = new McpManagement(
      directory(),
      {
        isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
        encryptString: (value) => safeStorage.encryptString(value),
        decryptString: (value) => safeStorage.decryptString(value),
        getSelectedStorageBackend: () =>
          process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'system',
      },
      (url) => shell.openExternal(url),
    )
    management.runtime.onComputerChange = syncShortcut
    return management
  }
  const sweep = () => void sweepMcpResults(directory()).catch(() => {})
  if (typeof app.whenReady === 'function') void app.whenReady().then(sweep)
  const cleanup = setInterval(sweep, 3600000)
  const monitor = setInterval(() => {
    if (stopKeyActive) syncShortcut()
    if (management?.active) void management.refresh().catch(() => {})
  }, 2000)
  cleanup.unref()
  monitor.unref()
  const preparing = new Map<string, AbortController>()
  const cancelPreparations = (reason: string) => {
    void fileTest.close().catch(console.error)
    for (const controller of preparing.values()) controller.abort(new Error(reason))
  }
  const requireNoPreparation = (id: string) => {
    if (preparing.has(id))
      throw new Error('Wait for this task preparation to finish or stop it first.')
  }
  const stopAll = () => {
    const hadManualServers = management?.active
    const closeManual = management?.close()
    const pending = [
      service?.stopAll(),
      results?.stopAll(),
      hadManualServers ? closeManual : undefined,
    ].filter((work): work is Promise<unknown> => work !== undefined)
    if (pending.length) return Promise.allSettled(pending)
  }
  let draining = false
  let shutdownRequested = false
  let timer: ReturnType<typeof setInterval> | undefined
  const stopScheduler = () => {
    clearInterval(timer)
    service?.store.scheduler.stop()
  }
  app.on('before-quit', (event) => {
    if (event.defaultPrevented) return
    shutdownRequested = true
    stopScheduler()
    cancelPreparations('Nawa is stopping the general agent.')
    if (draining) {
      event.preventDefault()
      return
    }
    const pending = stopAll()
    if (pending) {
      event.preventDefault()
      draining = true
      void pending.finally(() => {
        draining = false
        app.quit()
      })
    }
  })
  app.once('will-quit', () => {
    stopScheduler()
    clearInterval(cleanup)
    clearInterval(monitor)
    if (stopKeyActive) {
      globalShortcut.unregister(stopKey)
      stopKeyActive = false
    }
    void management?.close()
    service?.store.close()
  })
  const getService = () =>
    (service ??= new GeneralAgentService(
      new GeneralAgentStore(
        join(app.getPath('userData'), 'general-agent'),
        conversationDatabasePath(app.getPath('userData')),
      ),
      async (turn) => {
        const { runPiTurn } = await import('./pi')
        const { createGeneralAgentHostTools } = await import('./host-tools')
        const { createDelegationTools } = await import('./delegation')
        const { createConnectionAgentTools } = await import('../connections/agent-tools')
        const { createAgentNativeTools } = await import('../mcp/app-mcp')
        turn.signal.throwIfAborted()
        const { combineHostTools } = await import('../agents/selected-resource-tools')
        const scoped = turn.resources && selectedTools?.(turn.resources, turn.signal)
        const reads = turn.context?.readScope && createScopedReadTools(turn.context.readScope)
        const connected = createConnectionAgentTools(
          connections ?? {
            list: () => [],
            execute: async () => {
              throw new ConnectionError(
                'not-connected',
                'Connect an account in Settings → Connections before using connected-service tools.',
              )
            },
          },
          { downloadDirectory: join(turn.sessionDir, 'connected-files') },
        )
        try {
          // A separately selected model owns the computer connections exclusively.
          // Without an override, both Pi sessions use the same task client.
          const servers = turn.computerModel
            ? turn.mcpServers?.filter((s) => !s.computer)
            : turn.mcpServers
          const computerServers = turn.mcpServers?.filter((s) => s.computer) ?? []
          const mcpOptions = (selected: typeof turn.mcpServers) => ({
            resultDirectory: turn.sessionDir,
            servers: selected,
            borrowMcp: mcp().runtime.borrow,
            trackMcp: (client: import('./mcp-client').GeneralAgentMcpClient) =>
              mcp().runtime.track(client, basename(turn.sessionDir), directory(), selected ?? []),
          })
          const hostTools = createGeneralAgentHostTools(
            join(app.getPath('userData'), 'general-agent'),
            turn.cwd,
            readDesktopAiSettings,
            turn.model.vision,
            combineHostTools([
              createAgentNativeTools(
                turn.cwd,
                turn.signal,
                allowedTool(turn.context?.capabilities, 'open_documents'),
              ),
              fileEngines(
                turn.cwd,
                artifactChecks.cli,
                turn.context?.capabilities,
                false,
                artifactChecks.listOpen,
              ),
              scoped,
              reads,
              connected,
            ]),
            { ...mcpOptions(servers), artifactChecks },
          )
          const dedicated =
            turn.computerModel && computerServers.length
              ? createGeneralAgentHostTools(
                  directory(),
                  turn.cwd,
                  readDesktopAiSettings,
                  true,
                  undefined,
                  mcpOptions(computerServers),
                )
              : undefined
          try {
            const combined = combineHostTools([
              hostTools,
              turn.hostTools,
              createDelegationTools(turn, hostTools, dedicated ?? hostTools),
            ])
            const permitted = (name: string) =>
              allowedTool(turn.context?.capabilities, name) &&
              (!name.startsWith('connections_') || !!turn.context?.connectionTools?.includes(name))
            await runPiTurn({
              ...turn,
              mcpServers: servers,
              hostTools: {
                definitions: combined.definitions.filter((tool) => permitted(tool.name)),
                execute(request, signal) {
                  if (!permitted(request.name))
                    throw new Error('This tool is disabled for the agent.')
                  return combined.execute(request, signal)
                },
              },
            })
          } finally {
            await Promise.all([hostTools.close(), dedicated?.close()])
          }
        } finally {
          await scoped?.close()
          await reads?.close()
          await connected.close()
        }
      },
      (profileId, chatId) => generalAgentModel(readDesktopAiSettings(), profileId, chatId),
      (id) => {
        try {
          if (owner && !owner.isDestroyed() && owner.mainFrame.url.split('#')[0] === shellUrl.href)
            owner.send(GENERAL_AGENT_CHANGED, id)
        } catch {
          // A closing renderer can lose its frame between the check and delivery.
          // Reopening loads the latest SQLite snapshot.
        }
      },
      applicationRunCoordinator(app.getPath('userData')),
      artifactChecks,
      (chat, server) => {
        const runtime = management?.runtime
        if (!runtime?.owners(server).includes(chat)) return
        const status = syncShortcut()
        if (!status.shortcut || !status.servers.includes(server)) return
        try {
          return globalShortcut.isRegistered(stopKey) ? status.shortcut : undefined
        } catch {
          return undefined
        }
      },
    ))
  async function startTask(
    id: string,
    value: unknown,
    option: unknown,
    resources: unknown,
    taskOptions: unknown,
    assertCurrentDocument: () => void,
  ) {
    const active = getService()
    requireNoPreparation(id)
    const chat = active.requireIdle(id)
    // Validate and capture caller choices before the first asynchronous authorization.
    const capabilities = active.store.capabilities(id)
    const permitted = (name: string) => allowedTool(capabilities, name)
    const choices = decodeAgentTaskOptions(taskOptions)
    if (choices.execution?.verify && !permitted('verify_project'))
      throw new Error('Commands are disabled for this agent.')
    const options = permitted('read')
      ? choices
      : { ...choices, approvalMode: 'ask' as const, projectInstructions: false }
    const snapshot = resources === undefined ? undefined : decodeResourceSelection(resources)
    if (!permitted('read') && snapshot && (snapshot.files.length || snapshot.directories.length))
      throw new Error('File reading is disabled for this agent.')
    const explicitFolder = !!resources && typeof resources === 'object' && 'opened' in resources
    const modelId = option === undefined ? chat.modelId : option
    if (typeof modelId !== 'string' || modelId.length > 120)
      throw new Error('Invalid model profile.')
    if (typeof value !== 'string' || !value.trim() || value.length > 128_000)
      throw new Error('Enter a task of up to 128,000 characters.')
    const settings = readDesktopAiSettings()
    const model = generalAgentModel(settings, modelId, id, options.reasoning)
    if (options.computerModelId && capabilities)
      throw new Error('Choose the chat model directly for a standalone specialist.')
    const computerModel = options.computerModelId
      ? generalAgentModel(settings, options.computerModelId, id)
      : undefined
    if (computerModel && !computerModel.vision)
      throw new Error('Select a vision model for delegated computer use.')
    if (explicitFolder && snapshot?.opened !== null && !authorizeWorkspaceFolder)
      throw new Error('Workspace folder selection is unavailable.')
    const preparation = new AbortController()
    preparing.set(id, preparation)
    try {
      const folder = !explicitFolder
        ? undefined
        : snapshot!.opened === null
          ? null
          : await authorizeWorkspaceFolder!(snapshot!.opened)
      preparation.signal.throwIfAborted()
      if (snapshot && (snapshot.files.length || snapshot.directories.length) && !authorizeResource)
        throw new Error('Workspace resource validation is unavailable.')
      for (const path of snapshot?.files ?? []) {
        await authorizeResource!(path, 'file')
        preparation.signal.throwIfAborted()
      }
      for (const path of snapshot?.directories ?? []) {
        await authorizeResource!(path, 'directory')
        preparation.signal.throwIfAborted()
      }
      const cwd = folder === undefined ? chat.cwd : (folder ?? active.store.defaultFolder(id))
      const configured = permitted('mcp_list_tools')
        ? await mcp().snapshot(active.store.mcpAccess(id), (computerModel ?? model).vision)
        : []
      const mcpServers =
        chat.builtinRole === 'computer' ? configured.filter((s) => s.computer) : configured
      preparation.signal.throwIfAborted()
      const [{ createAgentNativeTools }, { GENERAL_AGENT_HOST_TOOL_NAMES }] = await Promise.all([
        import('../mcp/app-mcp'),
        import('./host-tools'),
      ])
      preparation.signal.throwIfAborted()
      // Inspect the same registered definitions used at execution, without invoking a tool
      // or connecting to MCP. Temporary selected-resource owners must also be released.
      const selectedCatalog = snapshot && selectedTools?.(snapshot, preparation.signal)
      const nativeTools = [
        'read',
        'ls',
        'write',
        'edit',
        process.platform === 'win32' ? 'powershell' : 'bash',
      ].filter(permitted)
      const { connectionToolNames } = await import('../connections/agent-tools')
      const { permitsTool } = await import('./computer-use')
      const connectionTools = permitted('connections_list_accounts')
        ? connectionToolNames(connections).filter(permitted)
        : []
      let availableTools: string[]
      try {
        availableTools = [
          ...nativeTools,
          ...fileEngines(cwd, artifactChecks.cli, capabilities).definitions.map(
            (tool) => tool.name,
          ),
          ...GENERAL_AGENT_HOST_TOOL_NAMES.filter((name) => !name.startsWith('connections_')),
          ...connectionTools,
          ...(createAgentNativeTools(cwd, preparation.signal)?.definitions.map(
            (tool) => tool.name,
          ) ?? []),
          ...(selectedCatalog?.definitions.map((tool) => tool.name) ?? []),
          ...(options.approvalMode === 'scoped-read' ? ['read_in_scope', 'list_in_scope'] : []),
        ].filter(permitted)
      } finally {
        await selectedCatalog?.close()
      }
      preparation.signal.throwIfAborted()
      const context = await prepareGeneralAgentContext(
        {
          cwd,
          model,
          profileId: modelId,
          specialistPrompt: active.store.specialistPrompt(id),
          capabilities,
          nativeTools,
          resources: snapshot,
          options,
          signal: preparation.signal,
          availableTools,
          connectionTools,
          mcpToolStatus(server, name) {
            const config = mcpServers.find((item) => item.name === server)
            if (!config || !permitsTool(config, name)) return false
            if (config.catalog?.some((item) => item.name === name)) return true
            return config.catalogComplete ? false : null
          },
        },
        {
          skills: (ids) => new ChatSkillsStore(app.getPath('userData')).snapshots(ids),
          connections: async () => mcpServers.map((server) => server.name),
        },
      )
      preparation.signal.throwIfAborted()
      assertCurrentDocument()
      if (draining || shutdownRequested) throw new Error('Nawa is stopping the general agent.')
      return active.send(id, value, modelId, snapshot, folder, {
        model,
        context,
        mcpServers,
        computerModel,
      })
    } finally {
      if (preparing.get(id) === preparation) preparing.delete(id)
    }
  }

  const launchScheduled = (
    task: { chatId: string; prompt: string; modelId: string },
    check: () => void,
  ) => startTask(task.chatId, task.prompt, task.modelId, undefined, { approvalMode: 'ask' }, check)

  const startScheduler = (active: GeneralAgentService) => {
    if (timer || shutdownRequested) return
    let ticking = false
    const tick = async () => {
      if (
        ticking ||
        shutdownRequested ||
        !owner ||
        owner.isDestroyed() ||
        owner.mainFrame.url.split('#')[0] !== shellUrl.href
      )
        return
      ticking = true
      try {
        await active.store.scheduler.tick(
          (id) => preparing.has(id) || active.busy(id),
          launchScheduled,
        )
      } catch (error) {
        console.error('Failed to check scheduled tasks', error)
      } finally {
        ticking = false
      }
    }
    timer = setInterval(() => void tick(), 15_000)
    timer.unref()
    void tick()
  }

  ipcMain.handle(GENERAL_AGENT_CHANNEL, async (event, action: unknown, ...args: unknown[]) => {
    const window = getWindow()
    const configurationAction =
      typeof action === 'string' &&
      [
        'pickComputerApp',
        'computerStatus',
        'mcpInventory',
        'manageMcp',
        'showMcpConfig',
        'checkMcpConfig',
        'registerMcpServer',
        'localMcpServers',
        'launchMcpServer',
        'stopMcpServer',
        'setMcpAutoLaunch',
      ].includes(action)
    if (
      !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame ||
      event.senderFrame.url.split('#')[0] !== shellUrl.href
    )
      throw new Error('General agent controls are available only in the Nawa desktop workspace.')
    if (configurationAction) {
      if (
        (!window || window.isDestroyed() || window.webContents !== event.sender) &&
        !isSettingsSender?.(event.sender)
      )
        throw new Error('General agent controls are available only in the Nawa desktop workspace.')
      if (
        draining ||
        (shutdownRequested && action !== 'checkMcpConfig' && action !== 'localMcpServers')
      )
        throw new Error('Nawa is stopping the general agent.')
      if (action === 'computerStatus') {
        const status = syncShortcut()
        const deskDive = await management?.runtime.deskDiveSupervision()
        return deskDive ? { ...status, deskDive } : status
      }
      if (action === 'pickComputerApp') {
        const selection = await dialog.showOpenDialog({
          properties: ['openFile'],
          ...(process.platform === 'win32' && {
            filters: [{ name: 'Application', extensions: ['exe'] }],
          }),
        })
        return selection.canceled ? undefined : selection.filePaths[0]
      }
      if (
        action === 'manageMcp' &&
        args[0] &&
        typeof args[0] === 'object' &&
        'action' in args[0] &&
        args[0].action === 'stopComputer'
      ) {
        return stopComputer()
      }
      if (action === 'showMcpConfig') {
        shell.showItemInFolder(await prepareAgentMcpConfig(directory()))
        return
      }
      return mcp().handle(action, args[0], args[1])
    }
    if (!window || window.isDestroyed() || window.webContents !== event.sender)
      throw new Error('General agent controls are available only in the Nawa desktop workspace.')
    if (owner !== event.sender) {
      cancelPreparations('The Nawa workspace closed while preparing the task.')
      owner = event.sender
      ownerDocument++
      const current = owner
      current.on('did-start-navigation', (details) => {
        if (owner !== current || !details.isMainFrame || details.isSameDocument) return
        ownerDocument++
        // Accepted runs belong to the backend. Only requests not yet accepted
        // must lose authority when the initiating document reloads or leaves.
        cancelPreparations('The Nawa workspace closed while preparing the task.')
      })
      owner.once('destroyed', () => {
        if (owner === current) {
          cancelPreparations('The Nawa workspace closed while preparing the task.')
          owner = undefined
          ownerDocument++
        }
      })
    }
    const document = ownerDocument
    const assertCurrentDocument = () => {
      if (
        owner !== event.sender ||
        ownerDocument !== document ||
        window.isDestroyed() ||
        !event.senderFrame ||
        event.senderFrame !== window.webContents.mainFrame ||
        event.senderFrame.url.split('#')[0] !== shellUrl.href
      )
        throw new Error('The Nawa workspace closed while preparing the request.')
    }
    const readOnly = [
      'list',
      'query',
      'listFolders',
      'get',
      'getHistory',
      'getToolDetails',
      'export',
    ]
    if (draining || (shutdownRequested && !readOnly.includes(String(action))))
      throw new Error('Nawa is stopping the general agent.')
    const active = getService()
    startScheduler(active)
    if (action === 'startFileTest') return fileTest.start(args[0])
    if (action === 'approveFileTest') return fileTest.approve(args[0], args[1])
    if (action === 'closeFileTest') return fileTest.close(args[0])
    if (action === 'specialists') return active.store.specialists()
    if (action === 'saveSpecialist') {
      const draft = args[0]
      if (
        draft &&
        typeof draft === 'object' &&
        'mcpAccess' in draft &&
        draft.mcpAccess !== undefined &&
        (!('capabilities' in draft) ||
          draft.capabilities === undefined ||
          (Array.isArray(draft.capabilities) && draft.capabilities.includes('mcp')))
      )
        await mcp().validateSpecialistAccess(decodeMcpAccess(draft.mcpAccess))
      return active.store.saveSpecialist(draft, args[1])
    }
    if (action === 'deleteSpecialist') return active.store.deleteSpecialist(args[0])
    if (action === 'startSpecialist') {
      if (typeof args[0] !== 'string') throw new Error('Invalid agent ID.')
      return active.create(args[0])
    }
    const scheduler = active.store.scheduler
    if (action === 'schedules') return scheduler.list()
    if (action === 'saveSchedule') return scheduler.save(args[0])
    if (action === 'setScheduleEnabled') return scheduler.enable(args[0], args[1])
    if (action === 'deleteSchedule') return scheduler.remove(args[0])
    if (action === 'runSchedule') {
      const chatId = scheduler.chatId(args[0])
      requireNoPreparation(chatId)
      active.requireIdle(chatId)
      return scheduler.run(args[0], launchScheduled)
    }
    if (action === 'list') return active.list()
    if (action === 'tasks') return active.store.tasks()
    if (action === 'query') return active.query(args[0] as AgentHistoryQuery | undefined)
    if (action === 'listFolders')
      return active.store.listFolders(
        args[0] as Pick<AgentHistoryQuery, 'view' | 'agent'> | undefined,
      )
    if (action === 'create') return active.create()
    const [id, value, option, resources, taskOptions] = args
    if (typeof id !== 'string' || !/^[\da-f-]{36}$/i.test(id))
      throw new Error('Invalid general chat ID.')
    if (
      [
        'send',
        'rename',
        'archive',
        'delete',
        'restore',
        'purge',
        'pickFolder',
        'setWorkspaceFolder',
        'retrySave',
      ].includes(String(action))
    )
      requireNoPreparation(id)
    switch (action) {
      case 'recovery':
        active.requireIdle(id)
        return active.store.recovery(id, value)
      case 'stopCommand':
        return active.stopCommand(id, value)
      case 'rename':
        if (typeof value !== 'string') throw new Error('Invalid conversation title.')
        return active.rename(id, value)
      case 'archive':
        if (typeof value !== 'boolean') throw new Error('Invalid archive state.')
        return active.archive(id, value)
      case 'delete':
        return active.delete(id)
      case 'restore':
        return active.restore(id)
      case 'purge':
        return active.purge(id)
      case 'export':
        return active.store.export(id)
      case 'get':
        return active.get(id)
      case 'getHistory':
      case 'getToolDetails':
        if (
          typeof value !== 'string' ||
          (!/^[\da-f-]{36}$/i.test(value) && !(action === 'getHistory' && value === 'latest'))
        )
          throw new Error('Invalid general agent receipt ID.')
        return action === 'getHistory'
          ? active.store.history(id, value)
          : active.store.getToolDetails(id, value)
      case 'pickFolder': {
        const chat = active.requireIdle(id)
        const picked = await dialog.showOpenDialog(window, {
          defaultPath: chat.cwd,
          properties: ['openDirectory'],
        })
        assertCurrentDocument()
        if (shutdownRequested) throw new Error('Nawa is stopping the general agent.')
        requireNoPreparation(id)
        if (!picked.canceled && picked.filePaths[0]) active.setFolder(id, picked.filePaths[0])
        return active.get(id)
      }
      case 'setWorkspaceFolder': {
        active.requireIdle(id)
        if (value !== null && typeof value !== 'string')
          throw new Error('Invalid workspace folder.')
        if (value !== null && !authorizeWorkspaceFolder)
          throw new Error('Workspace folder selection is unavailable.')
        const folder = value === null ? null : await authorizeWorkspaceFolder!(value)
        // Folder authorization can await disk I/O. Recheck the sender before changing a chat.
        assertCurrentDocument()
        if (shutdownRequested) throw new Error('Nawa is stopping the general agent.')
        requireNoPreparation(id)
        active.setFolder(id, folder)
        return active.get(id)
      }
      case 'send':
        await startTask(id, value, option, resources, taskOptions, assertCurrentDocument)
        return
      case 'stop':
        preparing.get(id)?.abort(new Error('Task preparation stopped.'))
        return active.stop(id)
      case 'retrySave':
        return active.retrySave(id)
      case 'decide':
        return active.decide(id, value, option, resources, taskOptions)
      default:
        throw new Error('Unknown general agent action.')
    }
  })
  const resultService = () => {
    if (shutdownRequested) throw new Error('Nawa is stopping file checks.')
    return (results ??= new GeneralAgentResults(getService().store, artifactChecks))
  }
  return Object.assign(
    (chatId: string, userEntryId: string) => getService().store.artifactFolder(chatId, userEntryId),
    {
      listResults: (chatId: string, userEntryId: string) =>
        resultService().list(chatId, userEntryId),
      checkResult: (chatId: string, userEntryId: string, resultId: string) =>
        resultService().check(chatId, userEntryId, resultId),
    },
  )
}
