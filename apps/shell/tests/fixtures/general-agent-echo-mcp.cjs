// A real stdio MCP transport fixture without any external service or credentials.
const { writeFileSync } = require('node:fs')
const { createInterface } = require('node:readline')

if (process.env.NAWA_FIXTURE_PID_FILE)
  writeFileSync(process.env.NAWA_FIXTURE_PID_FILE, String(process.pid))

createInterface({ input: process.stdin }).on('line', (line) => {
  const request = JSON.parse(line)
  if (request.id === undefined) return
  let result
  switch (request.method) {
    case 'initialize':
      result = {
        protocolVersion: request.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'nawa-echo-fixture', version: '1' },
      }
      break
    case 'tools/list':
      result = {
        tools: [
          {
            name: 'echo',
            description: 'Echo a supplied message.',
            inputSchema: {
              type: 'object',
              properties: { message: { type: 'string' } },
              required: ['message'],
            },
          },
        ],
      }
      break
    case 'tools/call':
      if (request.params.name !== 'echo') throw new Error('Unknown fixture tool')
      result = {
        content: [
          {
            type: 'text',
            text: request.params.arguments.message + (process.env.TEST_SUFFIX ?? ''),
          },
        ],
      }
      break
    default:
      throw new Error('Unknown fixture method')
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\n')
})
