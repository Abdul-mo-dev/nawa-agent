// A real stdio MCP transport fixture without any external service or credentials.
const { writeFileSync } = require('node:fs')
const { createInterface } = require('node:readline')

if (process.env.NAWA_FIXTURE_PID_FILE)
  writeFileSync(process.env.NAWA_FIXTURE_PID_FILE, String(process.pid))

const computerTools =
  process.env.NAWA_FIXTURE_COMPUTER === '1'
    ? ['get_window_state', 'click', 'run_steps', 'get_session', 'verify_state', 'run_script']
    : []
const dynamicTools = process.env.NAWA_FIXTURE_DYNAMIC_TOOLS === '1'
let toolsChanged = false
const echoTool = {
  name: 'echo',
  title: 'Echo message',
  description: 'Echo a supplied message.',
  inputSchema: {
    type: 'object',
    properties: { message: { type: 'string' } },
    required: ['message'],
  },
}
const addedTool = {
  name: 'added',
  description: 'A tool added after the catalog changed.',
  inputSchema: { type: 'object' },
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const request = JSON.parse(line)
  if (request.id === undefined) return
  let result
  switch (request.method) {
    case 'initialize':
      result = {
        protocolVersion: request.params.protocolVersion,
        capabilities: { tools: dynamicTools ? { listChanged: true } : {} },
        serverInfo: { name: 'nawa-echo-fixture', version: '1' },
      }
      break
    case 'tools/list':
      result = {
        tools: computerTools.length
          ? computerTools.map((name) => ({ name, inputSchema: { type: 'object' } }))
          : dynamicTools && toolsChanged
            ? [echoTool, addedTool]
            : [echoTool],
      }
      if (process.env.NAWA_FIXTURE_PAGED === '1' && !toolsChanged)
        result.tools.push(
          ...Array.from({ length: 60 }, (_, i) => ({ ...echoTool, name: 'original_' + i })),
        )
      break
    case 'tools/call':
      if (request.params.name !== 'echo' && !computerTools.includes(request.params.name))
        throw new Error('Unknown fixture tool')
      result = {
        content: [
          {
            type: 'text',
            text:
              (request.params.name === 'get_window_state'
                ? 'window_id=' +
                  request.params.arguments.window_id +
                  ' pid=' +
                  request.params.arguments.pid +
                  ' elements=1 snapshot_id=s00000001 ui_tree_revision=1\n- [0] Edit "Test"\n'
                : '') +
              (request.params.arguments.message ?? '') +
              (process.env.TEST_SUFFIX ?? ''),
          },
        ],
      }
      if (dynamicTools && !toolsChanged) {
        toolsChanged = true
        process.stdout.write(
          JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }) + '\n',
        )
      }
      break
    default:
      throw new Error('Unknown fixture method')
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\n')
})
