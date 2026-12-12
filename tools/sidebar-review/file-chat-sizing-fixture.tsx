/* Layout reproduction using production shared controls, native editor styles,
   actual Markdown auxiliary panes, and the real shell file preview. No editor
   document engine or provider is started by this fixture. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  AiComposer,
  AiPanelResizer,
  ChatPanelHeader,
  ChatComposerToolbar,
  ChatModelPicker,
  ChatComposerMenu,
  ChatNewButton,
  CHAT_LABELS,
  applyAiPanelPrefs,
  useAiPanelWidth,
} from '@nawa/ui'
import { OutlinePane } from '../../apps/markdown/src/renderer/components/OutlinePane'
import { BacklinksPane } from '../../apps/markdown/src/renderer/components/BacklinksPane'
import { TagsPane } from '../../apps/markdown/src/renderer/components/TagsPane'
import { FilePreview } from '../../apps/shell/src/renderer/src/FilePreview'
import { LocaleProvider } from '../../apps/shell/src/renderer/src/locale'
import '@nawa/ui/tokens.css'
import '@nawa/ui/ai-panel-prefs.css'
import '@nawa/ui/ui-direction.css'
// The review server resolves this import to the selected editor's actual CSS.
import './file-chat-sizing-app.css'

declare const FILE_CHAT_REVIEW_APP: string
const app = FILE_CHAT_REVIEW_APP
const params = new URLSearchParams(location.search)
const side = params.get('side') === 'right' ? 'right' : 'left'
const dir = params.get('dir') === 'rtl' ? 'rtl' : 'ltr'
const lang = dir === 'rtl' ? 'ar' : 'en'
document.documentElement.dir = dir
document.documentElement.lang = lang
document.documentElement.dataset.theme = dir === 'rtl' ? 'dark' : 'light'
document.body.style.margin = '0'
applyAiPanelPrefs({ side })
const storageKey = app === 'preview' ? 'preview-ai-panel-width' : 'file-chat-review-width'
localStorage.setItem(storageKey, '700')

const record = {
  id: 'preview',
  folder: '/test/message.eml',
  folderName: 'message.eml',
  title: 'Preview',
  createdAt: 1,
  updatedAt: 1,
  messageCount: 0,
  modelId: '',
  revision: 0,
  draft: '',
  messages: [],
  baselineId: null,
  lastChatAt: null,
}
Object.assign(window, {
  aiOffice: { getAiSettings: async () => ({ chatModels: [] }), onFolderChanged: () => () => {} },
  nawaFilePreview: {
    read: async () => ({
      path: record.folder,
      name: record.folderName,
      sourceHash: 'hash',
      message: {
        subject: 'A preview document',
        headers: [],
        body: 'Read-only file preview content.',
        attachments: [],
        warnings: [],
      },
    }),
    verify: async () => {},
  },
  nawaHistory: {
    initialize: async () => ({ databasePath: 'test', imported: 0 }),
    list: async () => ({ conversations: [record], total: 1 }),
    get: async () => record,
    save: async () => ({ revision: 1, updatedAt: 2, title: 'Preview' }),
  },
  aiOfficeTabs: { close: async () => {} },
})

function Panel() {
  const panel = useAiPanelWidth(storageKey, true, app === 'sheets' ? 'sheet-grid' : 'dock')
  const className = ['docs', 'slides'].includes(app) ? 'ai-panel' : 'copilot'
  const labels = CHAT_LABELS[lang]
  return (
    <aside
      ref={panel.asideRef}
      id={panel.panelId}
      className={`nawa-chat-panel ${className}${panel.resizing ? ' ai-panel-resizing' : ''}`}
      style={app === 'sheets' ? undefined : { width: '100%' }}
    >
      <AiPanelResizer panel={panel} lang={lang} />
      <ChatPanelHeader
        lang={lang}
        leadingControl={<span className="nawa-chat-title">{labels.fileChat}</span>}
        newChatControl={<ChatNewButton lang={lang} onClick={() => {}} />}
        options={
          <button type="button" role="menuitem">
            {labels.export}
          </button>
        }
        onCollapse={() => {}}
        collapseLabel={lang === 'ar' ? 'إغلاق المحادثة' : 'Close chat'}
      >
        <button type="button" className="ai-header-btn" aria-label={labels.history}>
          <span aria-hidden="true">↶</span>
        </button>
      </ChatPanelHeader>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>File chat</div>
      <div className="ai-composer">
        <ChatComposerToolbar
          trailingControl={
            <ChatModelPicker
              lang={lang}
              compact
              loadSettings={async () => ({
                chatModels: [
                  {
                    id: 'local',
                    name: 'A long local model name',
                    provider: 'custom',
                    config: { model: 'local-model' },
                  },
                ],
                defaultChatModelId: 'local',
              })}
              onChange={() => {}}
            />
          }
        >
          <ChatComposerMenu lang={lang} label={lang === 'ar' ? 'المصادر' : 'Sources'} icon={null}>
            <p>Current document</p>
          </ChatComposerMenu>
        </ChatComposerToolbar>
        <AiComposer
          value=""
          busy={false}
          layout="inline"
          iconOnly
          placeholder="Message Nawa"
          hintIdle=""
          hintBusy=""
          sendLabel="Send"
          stopLabel="Stop"
          onChange={() => {}}
          onSend={() => {}}
          onStop={() => {}}
        />
      </div>
    </aside>
  )
}

function Fixture() {
  const [width, setWidth] = useState<number | null>(null)
  const [siblings, setSiblings] = useState(0)
  const [outlineWidth, setOutlineWidth] = useState(232)
  const reviewWindow = window as unknown as { fileChatReview?: Record<string, unknown> }
  Object.assign(reviewWindow, {
    fileChatReview: {
      ...reviewWindow.fileChatReview,
      resizeHost: setWidth,
      showSiblings: setSiblings,
      resizeOutline: setOutlineWidth,
      storageKey,
    },
  })
  return (
    <div id="review-host" style={{ width: width ?? '100%', height: '100vh' }}>
      {app === 'preview' ? (
        <LocaleProvider initial={lang}>
          <FilePreview path={record.folder} tabId="preview" />
        </LocaleProvider>
      ) : (
        <div className={app === 'sheets' ? 'app-shell' : 'app'}>
          {app === 'sheets' && <header />}
          <div className={app === 'sheets' ? 'sheet-body' : 'app-main'}>
            {app === 'sheets' ? (
              <Panel />
            ) : (
              <div className="ai-dock">
                <Panel />
              </div>
            )}
            {app === 'markdown' && siblings > 0 && (
              <>
                <OutlinePane
                  items={[{ level: 1, pos: 1, text: 'Document heading' }]}
                  onJump={() => {}}
                  width={outlineWidth}
                  onResize={setOutlineWidth}
                />
                <BacklinksPane path={null} onOpen={() => {}} />
                {siblings > 2 && <TagsPane onOpen={() => {}} />}
              </>
            )}
            <div
              data-file-content
              className={app === 'sheets' ? 'sheet-main' : 'app-content'}
              style={{ background: 'var(--canvas)' }}
            >
              <div
                className="editor-scroll"
                style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'auto' }}
              >
                <div style={{ width: 1200 }}>Opened document content</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<Fixture />)
