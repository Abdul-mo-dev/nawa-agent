import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildParseMap } from '../src/renderer/document/parse-map'
import { compileOps } from '../src/renderer/document/ops'
import { applyPatches } from '../src/renderer/document/patch'
import { createHtmlSkill, createHtmlSkillCore, type HtmlDocAccess } from '../src/renderer/ai/tools'

beforeEach(() =>
  vi.stubGlobal('window', {
    htmlApi: {
      imageSearch: vi.fn(async () => ({
        method: 'test',
        images: [{ imageUrl: 'https://example.com/a.png', title: 'A' }],
      })),
      aiGenerateImage: vi.fn(async () => ({ url: 'https://example.com/a.png' })),
      fetchImage: vi.fn(async () => ({ base64: 'iVBORw0KGgo=', mime: 'image/png' })),
      saveImage: vi.fn(async () => 'assets/a.png'),
    },
  }),
)
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function fixture() {
  let text = '<html><body><h1>Title</h1></body></html>'
  let version = 1
  let manual = 0
  const access: HtmlDocAccess = {
    getText: () => text,
    getVersion: () => version,
    getMap: () => buildParseMap(text, version),
    getLastManualVersion: () => manual,
    getFilePath: () => '/tmp/page.html',
    getSelectedSid: () => null,
    replaceAll: (next) => {
      text = next
      version++
    },
    applyOps: (ops) => {
      const plan = compileOps(text, access.getMap(), ops)
      if (plan.errors.length) return { ok: false, errors: plan.errors }
      const ranges: Array<[number, number]> = plan.patches.map((p) => [
        p.from,
        p.from + p.text.length,
      ])
      text = applyPatches(text, plan.patches)
      version++
      return { ok: true, ranges }
    },
  }
  const core = createHtmlSkillCore(access)
  core.buildContext()
  return {
    core,
    access,
    text: () => text,
    type: () => {
      text += '\n<!--manual-->'
      manual = ++version
    },
  }
}

describe('HTML media tools', () => {
  it('searches images without mutating the page', async () => {
    const f = fixture(),
      before = f.text()
    const r = await f.core.executeTool({
      id: '1',
      name: 'search_images',
      input: { query: 'forest' },
    })
    expect(r.output).toContain('https://example.com/a.png')
    expect(r.mutated).toBe(false)
    expect(f.text()).toBe(before)
  })
  it('inserts generated assets through document operations', async () => {
    const f = fixture()
    const r = await f.core.executeTool({
      id: '1',
      name: 'generate_image',
      input: { prompt: 'forest', alt: 'Trees' },
    })
    expect(r.mutated).toBe(true)
    expect(f.text()).toContain('src="assets/a.png"')
    expect(f.text()).toContain('alt="Trees"')
  })
  it('keeps manual edits made while generation is running', async () => {
    const f = fixture()
    vi.mocked(window.htmlApi.aiGenerateImage).mockImplementationOnce(async () => {
      f.type()
      return { url: 'https://example.com/a.png' }
    })
    const r = await f.core.executeTool({
      id: '1',
      name: 'generate_image',
      input: { prompt: 'forest' },
    })
    expect(r.isError).toBe(true)
    expect(f.text()).toContain('<!--manual-->')
    expect(f.text()).not.toContain('<img')
  })
  it('does not insert after cancellation', async () => {
    const f = fixture(),
      controller = new AbortController()
    vi.mocked(window.htmlApi.aiGenerateImage).mockImplementationOnce(async () => {
      controller.abort()
      return { url: 'https://example.com/a.png' }
    })
    const r = await f.core.executeTool(
      { id: '1', name: 'generate_image', input: { prompt: 'forest' } },
      controller.signal,
    )
    expect(r.isError).toBe(true)
    expect(f.text()).not.toContain('<img')
  })
  it('hides and refuses image generation when there is no provider', async () => {
    const f = fixture()
    f.access.imageGenerationAvailable = () => false
    const skill = createHtmlSkill(f.access, 'HTML')
    expect(skill.tools.some((tool) => tool.name === 'generate_image')).toBe(false)
    expect(
      (await skill.executeTool({ id: '1', name: 'generate_image', input: { prompt: 'forest' } }))
        .isError,
    ).toBe(true)
    expect(window.htmlApi.aiGenerateImage).not.toHaveBeenCalled()
  })
})
