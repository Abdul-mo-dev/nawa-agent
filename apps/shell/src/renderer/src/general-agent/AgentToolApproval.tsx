import { computerLabels } from './computer-labels'
import { useEffect, useMemo, useState } from 'react'
import type { AgentApproval } from '../../../shared/general-agent-api'
import { isMemoryTool } from '@nawa/agent-core'
import { chatUxLabels } from '../i18n/strings-chat-ux'
import { agentTaskLabels } from '../i18n/strings-general-agent-task'
import { useI18n } from '../locale'
import { ApprovalDocument } from './ApprovalDocument'
import { generalAgentLabels } from './labels'
import './agent-tool-approval.css'

// Parsing JSON restores escaped direction controls. Keep them visible in both
// the readable preview and the exact request, just as the main process does.
function visibleText(value: string) {
  return value.replace(
    /[\p{Cc}\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/gu,
    (character) =>
      ['\n', '\r', '\t'].includes(character)
        ? character
        : '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'),
  )
}

/** Only summarize shapes where every argument is displayed. Unknown actions stay expanded. */
function describeComputerStep(raw: string, lang: 'en' | 'ja' | 'ar') {
  const names: Record<string, string[]> = {
    click: ['Click', 'クリック', 'نقر'],
    double_click: ['Double-click', 'ダブルクリック', 'نقر مزدوج'],
    type_text: ['Type text', 'テキスト入力', 'كتابة نص'],
    press_key: ['Press key', 'キーを押す', 'ضغط مفتاح'],
    scroll: ['Scroll', 'スクロール', 'تمرير'],
    move_mouse: ['Move pointer', 'ポインター移動', 'تحريك المؤشر'],
    screenshot: ['Capture screen', '画面を撮影', 'التقاط الشاشة'],
    focus_window: ['Focus window', 'ウィンドウを選択', 'تحديد النافذة'],
  }
  try {
    const data = JSON.parse(raw)
    if (!data || typeof data !== 'object' || Array.isArray(data)) return
    const keys = Object.keys(data)
    const wrapped =
      typeof data.tool === 'string' &&
      keys.every((k) => k === 'tool' || k === 'args' || k === 'arguments')
    if ((!wrapped && keys.length !== 1) || ('args' in data && 'arguments' in data)) return
    const tool = wrapped ? data.tool : keys[0]
    if (!Object.hasOwn(names, tool)) return
    const args = wrapped ? ('args' in data ? data.args : data.arguments) : data[tool]
    const values =
      typeof args === 'object' && args && !Array.isArray(args)
        ? Object.entries(args)
            .map(([key, value]) => visibleText(key) + ' = ' + visibleText(JSON.stringify(value)))
            .join(' · ')
        : args === undefined
          ? ''
          : visibleText(JSON.stringify(args))
    return names[tool]![lang === 'ar' ? 2 : lang === 'ja' ? 1 : 0] + (values ? ' · ' + values : '')
  } catch {
    return
  }
}

type ActionLabel =
  | 'command'
  | 'readFile'
  | 'listFolder'
  | 'writeFile'
  | 'replaceFile'
  | 'editFile'
  | 'searchWeb'
  | 'readWeb'
  | 'connectedTool'
  | 'listAccounts'
  | 'searchMail'
  | 'readMail'
  | 'readAttachment'
  | 'draftMail'
  | 'sendMail'
  | 'searchCloudFiles'
  | 'readCloudFile'
  | 'uploadCloudFile'
  | 'replaceCloudFile'
  | 'listTeamsChats'
  | 'listTeams'
  | 'listTeamsChannels'
  | 'readTeamsMessages'
  | 'sendTeamsMessage'
  | 'reviewAction'
  | 'readHistory'
  | 'otherChats'
  | 'semanticHistory'

const connectedActions: Record<string, ActionLabel> = {
  connections_list_accounts: 'listAccounts',
  connections_search_mail: 'searchMail',
  connections_read_mail: 'readMail',
  connections_read_attachment: 'readAttachment',
  connections_draft_mail: 'draftMail',
  connections_send_mail: 'sendMail',
  connections_search_files: 'searchCloudFiles',
  connections_read_file: 'readCloudFile',
  connections_upload_file: 'uploadCloudFile',
  connections_list_chats: 'listTeamsChats',
  connections_list_teams: 'listTeams',
  connections_list_channels: 'listTeamsChannels',
  connections_read_messages: 'readTeamsMessages',
  connections_send_message: 'sendTeamsMessage',
}

function presentation(approval: AgentApproval): {
  label: ActionLabel
  target?: string
  open: boolean
  accountId?: string
} {
  const fallback = { label: 'reviewAction' as const, open: true }
  if (approval.details.length > 1_000_000) return fallback
  let input: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(approval.details)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
    input = parsed as Record<string, unknown>
  } catch {
    return fallback
  }
  const value = (key: string) =>
    typeof input[key] === 'string' && input[key] ? visibleText(input[key]) : undefined
  const known = (keys: readonly string[]) => Object.keys(input).every((key) => keys.includes(key))
  const connectedLabel = Object.hasOwn(connectedActions, approval.tool)
    ? connectedActions[approval.tool]
    : undefined
  if (connectedLabel) {
    const accountId = value('accountId')
    return {
      label:
        approval.tool === 'connections_upload_file' && value('fileId')
          ? 'replaceCloudFile'
          : connectedLabel,
      target: [value('service'), accountId].filter(Boolean).join(' / ') || undefined,
      accountId,
      // Recipients, body, attachments and destination remain fully visible for
      // review. Resolving a friendly account label never alters these exact args.
      open: approval.tool !== 'connections_list_accounts',
    }
  }
  if (isMemoryTool(approval.tool))
    return {
      label: 'readHistory',
      target: value('query') || value('turnId') || value('id'),
      open: true,
    }
  switch (approval.tool) {
    case 'search_other_conversations':
      return { label: 'otherChats', target: value('query'), open: true }
    case 'semantic_search_conversation':
      return { label: 'semanticHistory', target: value('query'), open: true }
    case 'file_read':
    case 'read_attachment':
      return { label: 'readFile', target: value('path'), open: true }
    case 'bash':
    case 'verify_project':
    case 'start_command':
    case 'powershell':
      return value('command')
        ? { label: 'command', target: value('command'), open: !known(['command', 'timeout']) }
        : fallback
    case 'read':
      return value('path')
        ? { label: 'readFile', target: value('path'), open: !known(['path', 'offset', 'limit']) }
        : fallback
    case 'ls':
      return value('path')
        ? { label: 'listFolder', target: value('path'), open: !known(['path', 'limit']) }
        : fallback
    case 'file_apply':
    case 'file_convert':
    case 'file_text':
    case 'compose_pdf':
      return {
        label: input.overwrite === true ? 'replaceFile' : 'writeFile',
        target: value('path'),
        open: true,
      }
    case 'write':
    case 'edit':
      return value('path')
        ? {
            label: approval.tool === 'write' ? 'writeFile' : 'editFile',
            target: value('path'),
            open: true,
          }
        : fallback
    case 'web_search':
      return value('query')
        ? { label: 'searchWeb', target: value('query'), open: !known(['query', 'maxResults']) }
        : fallback
    case 'web_fetch':
      return value('url')
        ? { label: 'readWeb', target: value('url'), open: !known(['url', 'maxChars']) }
        : fallback
    case 'mcp_call_tool':
      return value('server') && value('tool')
        ? { label: 'connectedTool', target: `${value('server')} / ${value('tool')}`, open: true }
        : fallback
    default:
      return fallback
  }
}

export function AgentToolApproval({
  approval,
  cwd,
  disabled,
  onDecision,
  onError,
}: {
  approval: AgentApproval
  cwd: string
  disabled?: boolean
  onDecision: (allow: boolean, repeat?: boolean | 'computer', reviewed?: number[]) => void
  onError: (message: string) => void
}) {
  const { lang } = useI18n()
  const t = generalAgentLabels(lang)
  const ux = chatUxLabels(lang)
  const task = agentTaskLabels(lang)
  const names = new Map([
    ['save_task_checkpoint', task.saveCheckpoint],
    ['save_project_note', task.saveNote],
    ['search_project_memory', task.searchNotes],
    ['start_command', task.startCommand],
    ['verify_project', task.verifyCommand],
  ])
  const action = useMemo(() => presentation(approval), [approval])
  const [checked, setChecked] = useState<number[]>([])
  const [detailsOpen, setDetailsOpen] = useState(action.open)
  const [accountLabel, setAccountLabel] = useState<string>()
  useEffect(() => {
    setAccountLabel(undefined)
    const api = window.nawaConnections
    if (!action.accountId || !api) return
    let active = true
    const refresh = () => {
      void api
        .get()
        .then((snapshot) => {
          if (!active) return
          const account = snapshot.accounts.find((item) => item.id === action.accountId)
          setAccountLabel(
            account ? [account.displayName, account.email].filter(Boolean).join(' · ') : undefined,
          )
        })
        .catch(() => {
          if (active) setAccountLabel(undefined)
        })
    }
    refresh()
    const unsubscribe = api.onChanged(refresh)
    return () => {
      active = false
      unsubscribe()
    }
  }, [action.accountId])
  return (
    <section className="pi-approval" aria-label={t.approval}>
      <div className="pi-approval-heading">
        <strong>{names.get(approval.tool) ?? ux[action.label]}</strong>
      </div>
      <div className="pi-approval-body" tabIndex={0} aria-label={t.approval}>
        {accountLabel && (
          <p className="pi-approval-account">
            {ux.connectedAccount} · <bdi>{visibleText(accountLabel)}</bdi>
          </p>
        )}
        {action.target && (
          <pre className="pi-approval-target" dir="ltr" aria-label={ux[action.label]}>
            {action.target}
          </pre>
        )}
        {approval.foreground && (
          <p>
            <strong>{computerLabels[lang].foregroundNotice}</strong>
          </p>
        )}
        {approval.desktopAccess && (
          <div className="pi-desktop-grant">
            <strong>
              <bdi>{visibleText(approval.desktopAccess.server)}</bdi>
            </strong>
            <p>
              {computerLabels[lang].controlNotice.replace(
                '{limit}',
                String(approval.desktopAccess.limit),
              )}
            </p>
            <p>
              {computerLabels[lang].stop} · <kbd dir="ltr">{approval.desktopAccess.shortcut}</kbd>
            </p>
            <button
              type="button"
              className="ex-secondary"
              disabled={disabled}
              onClick={() => onDecision(true, 'computer')}
            >
              {computerLabels[lang].allowTask}
            </button>
          </div>
        )}
        {!Object.hasOwn(connectedActions, approval.tool) &&
          !['readHistory', 'otherChats', 'semanticHistory'].includes(action.label) && (
            <div className="pi-approval-folder">
              {t.folder} · <bdi>{visibleText(cwd)}</bdi>
            </div>
          )}
        {approval.computerSteps && (
          <fieldset className="pi-computer-steps">
            <legend>{computerLabels[lang].review}</legend>
            {approval.computerSteps.map((step, index) => (
              <label key={index}>
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={checked.includes(index)}
                  onChange={(e) =>
                    setChecked(
                      e.target.checked ? [...checked, index] : checked.filter((i) => i !== index),
                    )
                  }
                />
                <span>{index + 1}</span>
                <span dir="auto" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {describeComputerStep(step, lang) ?? visibleText(step)}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <details
          className="pi-approval-details"
          open={detailsOpen}
          onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
        >
          <summary>{ux.exactDetails}</summary>
          <code dir="ltr">{visibleText(approval.tool)}</code>
          <pre dir="ltr">{visibleText(approval.details)}</pre>
        </details>
        <p>{t.permissions}</p>
        {names.has(approval.tool) && approval.tool !== 'save_task_checkpoint' && (
          <p>{task.sensitive}</p>
        )}
        <ApprovalDocument approval={approval} cwd={cwd} onError={onError} />
      </div>
      {approval.repeatable && (
        <div className="pi-command-grant">
          <small>{task.repeatHint}</small>
          <button
            type="button"
            className="ex-secondary"
            disabled={disabled}
            onClick={() => onDecision(true, true)}
          >
            {task.repeatCommand}
          </button>
        </div>
      )}
      <div className="pi-approval-actions">
        {[false, true].map((allow) => (
          <button
            type="button"
            key={String(allow)}
            className={allow ? 'ex-primary' : 'ex-secondary'}
            disabled={
              disabled ||
              (allow &&
                !!approval.computerSteps &&
                checked.length !== approval.computerSteps.length)
            }
            onClick={() =>
              allow && approval.computerSteps
                ? onDecision(
                    true,
                    false,
                    [...checked].sort((a, b) => a - b),
                  )
                : onDecision(allow)
            }
          >
            {allow ? t.allow : t.deny}
          </button>
        ))}
      </div>
    </section>
  )
}
