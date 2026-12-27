import { expect, it } from 'vitest'
import { directoryTools } from '../src/directory-capabilities'

const workflow = {
  generation: true,
  network: true,
  media: true,
  sources: [],
  task: 'Create a deck',
}
const tools = [
  'search_images',
  'generate_image',
  'image_search',
  'insert_web_image',
  'replace_image',
].map((name) => ({ name, description: 'Use insert_web_image or replace_image', inputSchema: {} }))

it('only offers HTML image search in network-enabled generation sessions', () => {
  const search = [tools[0]!]
  expect(directoryTools('html', 'edit', search, workflow)).toEqual(search)
  expect(directoryTools('html', 'read', search, workflow)).toEqual([])
  expect(directoryTools('html', 'edit', search, { ...workflow, network: false })).toEqual([])
  expect(directoryTools('html', 'edit', search, { ...workflow, generation: false })).toEqual([])
  expect(directoryTools('slides', 'edit', search, workflow)).toEqual([])
})

it('keeps staged slide guidance within the enabled actions without changing the live skill', () => {
  const offered = directoryTools('slides', 'edit', tools, workflow)
  expect(offered.map((t) => t.name)).toEqual(['generate_image', 'image_search'])
  expect(JSON.stringify(offered)).not.toMatch(/insert_web_image|replace_image/)
  expect(tools[1]?.description).toContain('insert_web_image')
})
