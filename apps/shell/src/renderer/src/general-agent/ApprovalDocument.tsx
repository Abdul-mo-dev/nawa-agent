import { useEffect, useMemo, useState } from 'react'
import type { AgentApproval } from '../../../shared/general-agent-api'
import type { TabSummary } from '../../../shared/tabs-api'
import { isWindowsPath, samePath } from '../explorer/model'
import { useI18n } from '../locale'
import { generalAgentLabels } from './labels'
import { engineWriters } from '../../../shared/agent-capabilities'

// A display hint only. Resolve ordinary relative targets; leave shell expansion, symlinks
// and ambiguous drive-relative paths to the tool and the native file-conflict workflow.
function documentTarget(tool: string, details: string, cwd: string) {
  if (tool !== 'write' && tool !== 'edit' && !engineWriters.includes(tool)) return
  let path: unknown
  try {
    path = JSON.parse(details).path
  } catch {
    return
  }
  if (typeof path !== 'string' || !path || /^[~@]/u.test(path) || path.includes('\u202f')) return
  const windows = isWindowsPath(cwd)
  if (!windows && path.includes('\\')) return
  const clean = path.replace(/\\/gu, '/')
  if (clean.split('/').includes('..') || (windows && /^[a-z]:(?!\/)/iu.test(clean))) return
  if (isWindowsPath(clean) || (!windows && clean.startsWith('/'))) return clean
  if (clean.startsWith('/')) return
  return (
    cwd.replace(/[\\/]+$/u, '') +
    '/' +
    clean
      .split('/')
      .filter((part) => part && part !== '.')
      .join('/')
  )
}

export function ApprovalDocument({
  approval,
  cwd,
  onError,
}: {
  approval: AgentApproval
  cwd: string
  onError: (message: string) => void
}) {
  const { lang } = useI18n()
  const text = generalAgentLabels(lang)
  const path = useMemo(
    () => documentTarget(approval.tool, approval.details, cwd),
    [approval.tool, approval.details, cwd],
  )
  const [tab, setTab] = useState<TabSummary>()
  useEffect(() => {
    setTab(undefined)
    const api = window.aiOfficeTabs
    if (!path || !api) return
    let live = true
    let changed = false
    const find = (tabs: TabSummary[]) => {
      if (live)
        setTab(
          tabs.find(
            (item) => item.filePath && item.kind !== 'preview' && samePath(item.filePath, path),
          ),
        )
    }
    const off = api.onChanged((tabs) => {
      changed = true
      find(tabs)
    })
    void api.list().then(
      (tabs) => {
        if (!changed) find(tabs)
      },
      () => {},
    )
    return () => {
      live = false
      off()
    }
  }, [path])
  if (approval.tool === 'bash' || approval.tool === 'powershell') return <p>{text.diskChanges}</p>
  if (!path || !tab) return null
  return (
    <p>
      {text.openDocumentConflict}{' '}
      <button
        type="button"
        className="pi-folder-button"
        onClick={() => {
          void window.aiOfficeTabs
            .activate(tab.id)
            .catch((error) => onError(error instanceof Error ? error.message : String(error)))
        }}
      >
        {text.openDocument} · <bdi>{tab.title}</bdi>
      </button>
    </p>
  )
}
