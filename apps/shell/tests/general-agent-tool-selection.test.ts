import { expect, it } from 'vitest'
import { initialTools } from '../src/main/general-agent/tool-selection'

it.each(['What is the weather today in Osaka?', '大阪の今日の天気', 'ما الطقس اليوم في أوساكا؟'])(
  'limits public weather prompts to web hints for %s',
  (prompt) => {
    expect(initialTools(prompt, undefined, undefined)).toEqual(['web_search', 'web_fetch'])
  },
)

it.each([
  ['Read this PDF', 'file_read', 'write'],
  ['Create an Excel report', 'create_xlsx', 'powershell'],
  ['Fix this Python project', 'edit', 'web_search'],
  ['Search for emails from today', 'connections_search_mail', 'web_search'],
  ['Open a website and click the button', 'delegate_task', 'write'],
  ['Explain quantum computing', undefined, 'web_search'],
] as const)('selects relevant tools for %s', (prompt, expected, unexpected) => {
  const tools = initialTools(prompt, undefined, undefined)
  if (expected) expect(tools).toContain(expected)
  else expect(tools).toHaveLength(0)
  expect(tools).not.toContain(unexpected)
})

it('uses selected file types and ignores unrelated directory names', () => {
  const tools = initialTools('Summarize this', undefined, {
    files: ['/project/test/receipt.pdf'],
    directories: [],
  })
  expect(tools).toContain('read_attachment')
  expect(tools).toContain('read_pdf')
  expect(tools).not.toContain('powershell')
})
