// Synthetic local data for the full production renderer. No model/network calls.
/* global window:readonly */
const base = '/workspace/appearance-fixture'
const messageCount = Number(localStorage.getItem('appearance.test.messages') || 0)
let appearance = {
  pattern: 'arabesque',
  intensity: 'subtle',
  color: 'theme',
  chat: true,
  directory: true,
  sidebar: false,
}
let aiPrefs = {
  fontSize: 'default',
  customFontSize: 14,
  spellcheck: true,
  side: 'right',
  openInNewDocs: true,
}
let fileCount = 2
let tabs = [{ id: 'home', kind: 'home', title: 'Home', active: true }]
const appearanceListeners = new Set(),
  folderListeners = new Set(),
  tabListeners = new Set(),
  fontListeners = new Set(),
  themeListeners = new Set()
const subscription = (set) => (handler) => {
  set.add(handler)
  return () => set.delete(handler)
}
const notify = (set, value) => {
  for (const handler of set) handler(value)
}
const record = {
  id: 'workspace-1',
  folder: base + '/Empty',
  folderName: 'Empty',
  title: 'Fixture conversation',
  createdAt: 1,
  updatedAt: 1,
  messageCount,
  modelId: '',
  revision: 0,
  draftRevision: 0,
  draft: '',
  messages: Array.from({ length: messageCount }, (_, i) => ({
    id: 'm' + i,
    role: i % 2 ? 'assistant' : 'user',
    text:
      i % 2
        ? 'The workspace is ready. Tell me what you would like to work on.'
        : 'Please help me with this workspace.',
    createdAt: i + 1,
  })),
  baselineId: null,
  lastChatAt: null,
  activeVersionId: 'v1',
  actions: [],
  versions: [
    { id: 'v1', label: 'Original', createdAt: 1, sourceMessageId: null, kind: 'original' },
  ],
}
const agent = {
  id: 'agent-1',
  title: 'Fixture agent chat',
  cwd: base + '/Empty',
  modelId: '',
  updatedAt: 1,
  entries: record.messages.map(({ id, role, text }) => ({ id, role, text })),
  running: false,
  approvals: [],
}
const file = (name) => ({
  path: base + '/Files/' + name,
  name,
  ext: name.split('.').pop(),
  mtimeMs: 1,
  sizeBytes: 32,
})
const api = (target) =>
  new Proxy(target, {
    get: (object, key) => {
      if (key in object) return object[key]
      if (String(key).startsWith('on')) return () => () => {}
      return async () => undefined // Unused optional platform services are unavailable in this fixture.
    },
  })
window.aiOffice = api({
  getLanguage: async () => 'en',
  onboardingSeen: async () => true,
  getTheme: async () => 'light',
  getDocumentTheme: async () => 'follow',
  onThemeChanged: subscription(themeListeners),
  setTheme: async (theme) => notify(themeListeners, theme),
  getAiPanelPrefs: async () => aiPrefs,
  onAiPanelPrefsChanged: subscription(fontListeners),
  getAppearancePreferences: async () => appearance,
  onAppearancePreferencesChanged: subscription(appearanceListeners),
  setAppearancePreferences: async (patch) => {
    appearance = { ...appearance, ...patch }
    notify(appearanceListeners, appearance)
    return appearance
  },
  workspaceRoots: async () => [
    { path: base, name: 'Demo workspace', usable: true, readable: true, removable: true },
  ],
  listWorkspaceFolder: async (dir) => ({
    dir,
    folders:
      dir === base
        ? ['Empty', 'Files'].map((name) => ({
            path: base + '/' + name,
            name,
            mtimeMs: 1,
            hasSubfolders: false,
          }))
        : [],
    files:
      dir === base + '/Files'
        ? Array.from({ length: fileCount }, (_, i) => file('file-' + (i + 1) + '.txt'))
        : [],
  }),
  onFolderChanged: subscription(folderListeners),
  recents: async () => ({ entries: [], total: 0, totalAll: 0 }),
  starred: async () => ({ entries: [], total: 0, totalAll: 0 }),
  getAiSettings: async () => ({
    provider: 'custom',
    providers: { custom: { baseUrl: 'http://localhost:9999/v1', apiKey: '', model: 'fixture' } },
    chatModels: [],
    customEndpoints: [],
  }),
  getAiCatalog: async () => [],
  getChatModels: async () => [],
  getDefaultSaveDir: async () => base,
  getAnalyticsEnabled: async () => true,
  getUpdateChannel: async () => 'stable',
  getAppVersion: async () => 'fixture',
  githubStars: async () => null,
  getUser: async () => null,
})
window.aiOfficeTabs = api({
  list: async () => tabs,
  onChanged: subscription(tabListeners),
  activate: async (id) => {
    tabs = tabs.map((tab) => ({ ...tab, active: tab.id === id }))
    notify(tabListeners, tabs)
  },
  close: async () => {
    tabs = tabs.filter((tab) => tab.kind === 'home').map((tab) => ({ ...tab, active: true }))
    notify(tabListeners, tabs)
  },
  setEditorSlot: () => {},
  notifyChromePressed: () => {},
})
window.nawaHistory = api({
  initialize: async () => ({ databasePath: ':memory:', imported: 0 }),
  list: async () => ({ conversations: [record], total: 1 }),
  listFolders: async () => [{ folder: record.folder, folderName: 'Empty' }],
  get: async () => ({ ...record }),
  create: async () => ({ ...record }),
  getDraft: async (id) => ({ id, text: '', revision: 0, updatedAt: 1, consumedRevision: null }),
  saveDraft: async (input) => ({
    id: input.id,
    text: input.text,
    revision: input.revision + 1,
    updatedAt: 1,
    consumedRevision: null,
  }),
  save: async () => ({ revision: 1, updatedAt: 1, title: record.title }),
})
window.nawaGeneralAgent = api({
  list: async () => (messageCount ? [agent] : []),
  query: async () => ({ conversations: [], total: 0 }),
  listFolders: async () => [],
  get: async () => ({ ...agent }),
  create: async () => ({ ...agent }),
  getHistory: async () => ({ entries: [] }),
  setWorkspaceFolder: async (_id, folder) => ({ ...agent, cwd: folder || base }),
})
window.nawaRag = api({
  settings: async () => ({
    settings: {
      enabled: false,
      model: '',
      baseUrl: '',
      apiKey: '',
      batchSize: 16,
      chunkSize: 1000,
    },
  }),
  statuses: async () => [],
  progress: async () => ({ running: false }),
})
window.nawaAnalytics = api({
  statuses: async () => [],
  progress: async () => ({ running: false }),
  settings: async () => ({}),
})
window.nawaSources = api({ statuses: async () => [] })
window.nawaDirectory = api({})
window.nawaFilePreview = api({
  read: async (path) => ({
    path,
    name: 'message.eml',
    sourceHash: 'fixture-hash',
    message: {
      subject: 'Preview example',
      headers: [{ name: 'From', value: 'demo@example.test' }],
      body: 'A local preview fixture.',
      attachments: [],
      warnings: [],
    },
  }),
  verify: async () => {},
  recognizeText: async () => '',
})
window.patternProbe = {
  appearance: () => appearance,
  setAppearance: (patch) => window.aiOffice.setAppearancePreferences(patch),
  setFileCount: (count) => {
    fileCount = count
    notify(folderListeners)
  },
  setFont: (fontSize) => {
    aiPrefs = { ...aiPrefs, fontSize }
    notify(fontListeners, aiPrefs)
  },
  setTheme: (theme) => window.aiOffice.setTheme(theme),
  openPreview: () => {
    tabs = [
      { ...tabs[0], active: false },
      {
        id: 'preview-1',
        kind: 'preview',
        title: 'Preview mail',
        filePath: base + '/Files/message.eml',
        active: true,
      },
    ]
    notify(tabListeners, tabs)
  },
}
localStorage.setItem('nawa.shell.destination.v1', 'files')
localStorage.setItem(
  'nawa.explorer.location.v1',
  JSON.stringify({ kind: 'folder', path: base + '/Empty' }),
)
localStorage.setItem('nawa.shell.chat-mode.v1', 'workspace')
localStorage.setItem('nawa.explorer.expanded.v1', JSON.stringify([base]))
