import { useEffect, useMemo, useState } from 'react'
import type { AgentApproval } from '../../../shared/general-agent-api'
import { chatUxLabels } from '../i18n/strings-chat-ux'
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

type ActionLabel =
  | 'command'
  | 'readFile'
  | 'listFolder'
  | 'writeFile'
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
  switch (approval.tool) {
    case 'bash':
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
  onDecision: (allow: boolean) => void
  onError: (message: string) => void
}) {
  const { lang } = useI18n()
  const t = generalAgentLabels(lang)
  const ux = chatUxLabels(lang)
  const action = useMemo(() => presentation(approval), [approval])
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
        <strong>{ux[action.label]}</strong>
        <code dir="ltr">{visibleText(approval.tool)}</code>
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
        {!Object.hasOwn(connectedActions, approval.tool) && (
          <div className="pi-approval-folder">
            {t.folder} · <bdi>{visibleText(cwd)}</bdi>
          </div>
        )}
        <details
          className="pi-approval-details"
          open={detailsOpen}
          onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
        >
          <summary>{ux.exactDetails}</summary>
          <pre dir="ltr">{visibleText(approval.details)}</pre>
        </details>
        <p>{t.permissions}</p>
        <ApprovalDocument approval={approval} cwd={cwd} onError={onError} />
      </div>
      <div className="pi-approval-actions">
        {[false, true].map((allow) => (
          <button
            type="button"
            key={String(allow)}
            className={allow ? 'ex-primary' : 'ex-secondary'}
            disabled={disabled}
            onClick={() => onDecision(allow)}
          >
            {allow ? t.allow : t.deny}
          </button>
        ))}
      </div>
    </section>
  )
}
