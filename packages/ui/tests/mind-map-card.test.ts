/** @vitest-environment jsdom */
// Modified for Nawa: tests shared mind maps through native editor tools.
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { MindMapTreeNode } from '@nawa/agent-core'
import { MindMapCard, type MindMapCardProps } from '../src/MindMapCard'

const tree: MindMapTreeNode = {
  label: 'Doc',
  children: [{ label: 'A', children: [{ label: 'A1' }] }, { label: 'B' }],
}

const roots: Root[] = []
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

function renderCard(
  onInsert?: (svg: string, size: { width: number; height: number }) => void,
  options: Partial<MindMapCardProps> = {},
): void {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => {
    root.render(
      createElement(MindMapCard, {
        lang: 'en',
        tree,
        onAsk: () => {},
        onJumpBlock: () => {},
        onInsert,
        ...options,
      }),
    )
  })
}

describe('MindMapCard exports', () => {
  it('the SVG button downloads the baked standalone SVG', () => {
    renderCard(() => {})
    const serializer = vi.spyOn(XMLSerializer.prototype, 'serializeToString')
    const created: Blob[] = []
    const downloads: string[] = []
    const URLRecord = URL as unknown as Record<string, unknown>
    const hadCreate = typeof URLRecord.createObjectURL === 'function'
    const hadRevoke = typeof URLRecord.revokeObjectURL === 'function'
    if (!hadCreate) URLRecord.createObjectURL = () => ''
    if (!hadRevoke) URLRecord.revokeObjectURL = () => {}
    const createObjectURL = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation((blob: Blob | MediaSource) => {
        created.push(blob as Blob)
        return 'blob:export'
      })
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download)
    })
    try {
      const buttons = document.querySelectorAll('.ai-mindmap-actions button')
      expect(buttons.length).toBe(6)
      act(() => {
        ;(buttons[4] as HTMLButtonElement).click()
      })

      expect(downloads).toEqual(['mindmap.svg'])
      expect(created.length).toBe(1)
      expect(created[0].type).toBe('image/svg+xml;charset=utf-8')
      expect(created[0].size).toBeGreaterThan(0)
      // the file is the palette-baked standalone SVG the PNG rasterizes from
      expect(serializer).toHaveBeenCalledTimes(1)
      const raw = String(serializer.mock.results[0].value)
      expect(raw).toContain('<svg')
      expect(raw).toContain('fill="#ffffff"')
      expect(raw).toContain('stroke="#d0d3d8"')
    } finally {
      createObjectURL.mockRestore()
      revokeObjectURL.mockRestore()
      anchorClick.mockRestore()
      serializer.mockRestore()
      if (!hadCreate) delete URLRecord.createObjectURL
      if (!hadRevoke) delete URLRecord.revokeObjectURL
    }
  })

  it('the insert button hands over the baked SVG and its layout size', async () => {
    const onInsert = vi.fn()
    renderCard(onInsert)
    const buttons = document.querySelectorAll('.ai-mindmap-actions button')
    expect(buttons.length).toBe(6)
    await act(async () => {
      ;(buttons[5] as HTMLButtonElement).click()
    })

    expect(onInsert).toHaveBeenCalledTimes(1)
    const [svg, size] = onInsert.mock.calls[0]
    // the receiver gets the same palette-baked file the exports build from
    expect(String(svg)).toContain('<svg')
    expect(String(svg)).toContain('fill="#ffffff"')
    expect(size.width).toBeGreaterThan(0)
    expect(size.height).toBeGreaterThan(0)
  })
})

it('collapses and expands without asking, and supports keyboard follow-up', () => {
  const onAsk = vi.fn()
  renderCard(undefined, { onAsk })
  const toggle = document.querySelector<SVGGElement>('.ai-mindmap-node.root .ai-mindmap-toggle')!
  act(() => {
    toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  expect(document.querySelectorAll('.ai-mindmap-node')).toHaveLength(1)
  expect(toggle.getAttribute('aria-label')).toBe('Expand branch')
  expect(onAsk).not.toHaveBeenCalled()
  act(() => {
    toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  expect(document.querySelectorAll('.ai-mindmap-node')).toHaveLength(4)
  const node = document.querySelector<SVGGElement>('.ai-mindmap-node[aria-label="A1"]')!
  act(() => {
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  expect(onAsk).toHaveBeenCalledExactlyOnceWith('A1')
})

it('handles stale citations without triggering a follow-up', () => {
  const onAsk = vi.fn(),
    onJumpBlock = vi.fn(() => false)
  renderCard(undefined, { tree: { ...tree, block: 0 }, onAsk, onJumpBlock })
  const badge = document.querySelector('.ai-mindmap-badge')!
  act(() => {
    badge.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  expect(onJumpBlock).toHaveBeenCalledExactlyOnceWith(0)
  expect(onAsk).not.toHaveBeenCalled()
  expect(document.querySelector('[role="status"]')?.textContent).toContain('document has changed')
})

it('disables document insertion and follow-up during an active run', () => {
  const onAsk = vi.fn(),
    onInsert = vi.fn()
  renderCard(onInsert, { disabled: true, onAsk })
  const button = document.querySelector<HTMLButtonElement>('[aria-label="Insert into document"]')!
  expect(button.disabled).toBe(true)
  act(() => {
    button.click()
    document
      .querySelector('.ai-mindmap-node')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  expect(onInsert).not.toHaveBeenCalled()
  expect(onAsk).not.toHaveBeenCalled()
})

it('reports asynchronous insertion failures', async () => {
  renderCard(undefined, {
    onInsert: async () => {
      throw new Error('Changed source')
    },
  })
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[aria-label="Insert into document"]')!.click()
  })
  expect(document.querySelector('[role="status"]')?.textContent).toContain('Could not insert')
})
