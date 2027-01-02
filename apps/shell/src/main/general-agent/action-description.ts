import type { AgentActionDescriptor } from '../../shared/general-agent-outcome'
import { CONNECTION_AGENT_TOOL_NAMES } from '../connections/agent-tools'

function target(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  return value
    .slice(0, 320)
    .replace(
      /[\p{Cc}\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/gu,
      (character) => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'),
    )
    .slice(0, 320)
}

/** Keep readable action descriptions separate from lazy arguments, contents, and credentials. */
export function describeAgentAction(
  name: string,
  input: Record<string, unknown>,
): AgentActionDescriptor | undefined {
  const path = target(input.path ?? input.directory)
  if (name === 'connections_list_accounts') return { kind: 'discoverTools' }
  if (CONNECTION_AGENT_TOOL_NAMES.includes(name))
    return {
      kind: 'connectedTool',
      target: target([target(input.service), target(input.accountId)].filter(Boolean).join(' / ')),
    }
  switch (name) {
    case 'read':
    case 'read_in_scope':
      return { kind: 'readFile', target: path }
    case 'check_output':
      return { kind: 'checkOutput', target: path }
    case 'delegate_task':
      return { kind: 'delegateTask', target: target(input.role) }
    case 'ls':
    case 'list_in_scope':
      return { kind: 'listFolder', target: path }
    case 'write':
      return { kind: 'writeFile', target: path }
    case 'edit':
      return { kind: 'editFile', target: path }
    case 'record_output':
      return { kind: 'recordOutput', target: path }
    case 'file_apply':
    case 'file_convert':
    case 'compose_pdf':
    case 'file_text':
      return { kind: input.overwrite === true ? 'editFile' : 'createDocument', target: path }
    case 'create_docx':
    case 'create_xlsx':
    case 'create_pptx':
      return { kind: 'createDocument', target: path }
    case 'read_docx':
    case 'file_read':
    case 'read_pdf':
      return { kind: 'readDocument', target: path }
    case 'read_document':
    case 'read_sheet':
    case 'read_deck':
      return { kind: 'readDocument', target: target(input.document) }
    case 'insert_content':
    case 'replace_blocks':
    case 'apply_ops':
    case 'apply_sheet_ops':
    case 'apply_slide_ops':
      return { kind: 'editDocument', target: target(input.document) }
    case 'bash':
    case 'start_command':
    case 'verify_project':
    case 'powershell': {
      // Only a simple executable token is useful here; shell arguments can contain credentials.
      const command = typeof input.command === 'string' ? input.command : ''
      const executable = /^\s*([a-zA-Z0-9_./\\:-]+)(?:\s|$)/.exec(command)?.[1]
      return { kind: 'command', target: target(executable?.replace(/\\/g, '/').split('/').pop()) }
    }
    case 'web_search':
      return { kind: 'searchWeb' }
    case 'web_search_detail':
      return { kind: 'readWeb' }
    case 'web_fetch': {
      let url: string | undefined
      try {
        const value = new URL(String(input.url))
        // User info, query strings and fragments can contain access tokens.
        if (value.protocol === 'http:' || value.protocol === 'https:')
          url = target(value.origin + value.pathname)
      } catch {
        /* The complete invalid input remains available in its exact receipt. */
      }
      return { kind: 'readWeb', target: url }
    }
    case 'mcp_list_tools':
      return { kind: 'discoverTools', target: target(input.server) }
    case 'mcp_call_tool': {
      const server = target(input.server)
      const tool = target(input.tool)
      return {
        kind: 'connectedTool',
        target: server && tool ? target(`${server} / ${tool}`) : server,
      }
    }
    default:
      return undefined
  }
}
