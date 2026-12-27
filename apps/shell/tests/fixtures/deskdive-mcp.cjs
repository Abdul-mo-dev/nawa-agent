// Stdio test server. No desktop access or input injection.
const { createInterface } = require('node:readline')
const { appendFileSync, readFileSync } = require('node:fs')
let step = 1
const tools = [
  'desktop_observe',
  'desktop_act',
  'overlay_annotate',
  'session_status',
  'session_resume',
  'session_stop',
  'run_script',
]
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) return
  let result
  if (method === 'initialize')
    result = {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'deskdive', version: '0.5.1' },
    }
  else if (method === 'tools/list')
    result = { tools: tools.map((name) => ({ name, inputSchema: { type: 'object' } })) }
  else if (method === 'tools/call') {
    appendFileSync(process.env.LOG, params.name + '\n')
    result = {
      content: [
        {
          type: 'text',
          text: params.name === 'session_status' ? 'fixture response' : 'fixture-screen-' + ++step,
        },
      ],
    }
    if (params.name === 'desktop_observe') {
      if (params.arguments.include_image !== false)
        result.content.push({
          type: 'image',
          mimeType: 'image/png',
          data:
            process.env.IMAGE ||
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a8QAAAAASUVORK5CYII=',
        })
      result.structuredContent = {
        bounds: { x: 0, y: 0, width: 1, height: 1 },
        ...(process.env.CROPPED ? { roi: { x: 9, y: 9, width: 1, height: 1 } } : {}),
      }
    }
    if (params.name === 'session_status')
      result.structuredContent = {
        state: process.env.STATE_FILE
          ? readFileSync(process.env.STATE_FILE, 'utf8')
          : process.env.STATE || 'ready',
        host_capabilities: {
          operations: { observe: true, act: true, workflow_v1: true },
          intervention: true,
        },
        supervision: {
          confirmation_available: process.env.HUD !== 'off',
          review: { review_policy: 'standard' },
        },
      }
  } else throw Error('Unexpected test request')
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')
})
