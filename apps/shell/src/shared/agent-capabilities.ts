export const engineWriters = ['file_apply', 'file_convert', 'compose_pdf', 'file_text']
export const capabilityKeys = [
  'read',
  'search',
  'analysis',
  'write',
  'word',
  'excel',
  'slides',
  'pdf',
  'commands',
  'web',
  'connections',
  'mcp',
] as const
export type AgentCapability = (typeof capabilityKeys)[number]
export const defaultCapabilities: AgentCapability[] = ['read', 'word', 'excel', 'slides', 'pdf']
export function decodeCapabilities(value: unknown): AgentCapability[] {
  if (
    !Array.isArray(value) ||
    value.length > capabilityKeys.length ||
    value.some((item) => !capabilityKeys.includes(item)) ||
    new Set(value).size !== value.length ||
    (!value.includes('read') && (value.includes('search') || value.includes('analysis')))
  )
    throw new Error('Invalid agent capabilities.')
  return capabilityKeys.filter((key) => value.includes(key))
}

export const analysisReadTools = [
  'discover_datasets',
  'describe_dataset',
  'query_sql',
  'query_data',
  'analyze_data',
  'inspect_result',
] as const

const groups: Record<AgentCapability, readonly string[]> = {
  search: ['search_contents'],
  analysis: analysisReadTools,
  read: [
    'read',
    'ls',
    'list_in_scope',
    'read_in_scope',
    'read_attachment',
    'read_file',
    'list_directory',
    // Only the list of already selected files. Content search across
    // folders, analytics and remote knowledge stay outside specialist Read.
    'list_files',
    'record_output',
    'check_output',
    'search_project_memory',
    'search_other_conversations',
    'semantic_search_conversation',
  ],
  write: ['write', 'edit', 'save_project_note'],
  word: [
    'create_docx',
    'insert_content',
    'replace_blocks',
    'apply_ops',
    'read_docx',
    'read_document',
  ],
  excel: ['create_xlsx', 'read_sheet', 'apply_sheet_ops'],
  slides: ['create_pptx', 'read_deck', 'apply_slide_ops'],
  pdf: ['read_pdf', 'compose_pdf'],
  commands: [
    'bash',
    'powershell',
    'start_command',
    'command_status',
    'stop_command',
    'verify_project',
  ],
  web: ['web_search', 'web_search_detail', 'web_fetch'],
  connections: [],
  mcp: [],
}
const always = [
  'search_conversation',
  'get_conversation_turn',
  'list_artifacts',
  'get_artifact',
  'list_attachments',
  'search_tool_results',
  'get_tool_result',
  'get_conversation_summary',
  'save_task_checkpoint',
  'select_task_tools',
  'read_task_result',
]
export function allowedTool(caps: readonly AgentCapability[] | undefined, name: string) {
  if (!caps || always.includes(name)) return true
  if (name.startsWith('connections_')) return caps.includes('connections')
  if (name.startsWith('mcp_')) return caps.includes('mcp')
  if (name === 'open_documents')
    return (
      caps.includes('read') &&
      caps.includes('word') &&
      caps.includes('slides') &&
      caps.includes('excel') &&
      caps.includes('pdf')
    )
  if (name === 'file_read') return caps.includes('read')
  if (name === 'file_convert')
    return (
      caps.includes('read') &&
      caps.some((key) => ['write', 'word', 'excel', 'slides', 'pdf'].includes(key))
    )
  if (name === 'file_apply' || name === 'file_guide')
    return caps.some((key) => ['word', 'excel', 'slides'].includes(key))
  if (name === 'file_text') return caps.includes('write')
  if (
    !caps.includes('read') &&
    (name.startsWith('read_') || groups.search.includes(name) || groups.analysis.includes(name))
  )
    return false
  return caps.some((key) => groups[key].includes(name))
}
