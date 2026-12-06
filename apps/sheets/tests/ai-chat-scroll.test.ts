/** @vitest-environment jsdom */
import { act, createElement, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useChatSkills } from '@nawa/ui'
import { AiChatPanel } from '../src/renderer/ai/AiChatPanel'

type Props = ComponentProps<typeof AiChatPanel>
const noop = () => {}
const props: Omit<Props, 'chatSkillsDraft'> = {
  isOpen: true,
  hasContent: true,
  conversationKey: 'workbook:chat:original',
  chat: [{ role: 'assistant', text: 'Result', tools: [] }],
  attachments: [],
  attachNotice: null,
  prompt: '',
  preview: null,
  aiBusy: false,
  scopeRange: null,
  scopeColumns: null,
  scopeLocked: false,
  onDraftContextChange: noop,
  onPickAttachments: noop,
  onAddAttachmentPaths: noop,
  onAddPastedImage: noop,
  onRemoveAttachment: noop,
  onPromptChange: noop,
  onSend: noop,
  onStop: noop,
  onNewChat: noop,
  onUndo: noop,
  onScopeDismiss: noop,
  onCitation: noop,
  onExpand: noop,
  onCollapse: noop,
}
function Editor({ conversationKey = props.conversationKey, isOpen = true } = {}) {
  const chatSkillsDraft = useChatSkills()
  return createElement(AiChatPanel, { ...props, conversationKey, isOpen, chatSkillsDraft })
}

it('uses the managed conversation key to reset the shared viewport without resetting on ordinary renders', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1000)
  const viewportHeight = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = (values = {}) => act(async () => root.render(createElement(Editor, values)))
  try {
    await render()
    const log = host.querySelector<HTMLDivElement>('.nawa-editor-chat-scroll')!
    expect(log.scrollTop).toBe(800)
    await act(async () => {
      log.scrollTop = 100
      log.dispatchEvent(new Event('scroll', { bubbles: true }))
    })
    await render()
    expect(log.scrollTop).toBe(100)
    expect(host.querySelector('.nawa-jump-to-latest')).not.toBeNull()
    await render({ conversationKey: 'workbook:chat:alternative' })
    expect(log.scrollTop).toBe(800)
    expect(host.querySelector('.nawa-jump-to-latest')).toBeNull()
    await render({ isOpen: false })
    expect(host.querySelector('.nawa-editor-chat-scroll')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    height.mockRestore()
    viewportHeight.mockRestore()
    vi.unstubAllGlobals()
  }
})
