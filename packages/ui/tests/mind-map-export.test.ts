/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from 'vitest'
import { rasterizeMindMapSvg } from '../src/mind-map-export'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function renderer(fail = false) {
  const revoke = vi.fn()
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:map', revokeObjectURL: revoke })
  vi.stubGlobal(
    'Image',
    class {
      onload?: () => void
      onerror?: () => void
      set src(_url: string) {
        queueMicrotask(() => (fail ? this.onerror?.() : this.onload?.()))
      }
    },
  )
  const canvas = document.createElement('canvas')
  vi.spyOn(canvas, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(canvas, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA')
  vi.spyOn(canvas, 'toBlob').mockImplementation((done) =>
    done(new Blob(['png'], { type: 'image/png' })),
  )
  vi.spyOn(document, 'createElement').mockReturnValue(canvas)
  return { canvas, revoke }
}

it('encodes a PNG blob directly without a CSP-restricted fetch', async () => {
  const { canvas, revoke } = renderer()
  const result = await rasterizeMindMapSvg('<svg/>', { width: 400, height: 200 })
  expect([canvas.width, canvas.height]).toEqual([800, 400])
  expect(result.blob.type).toBe('image/png')
  expect(result.dataUrl).toMatch(/^data:image\/png/)
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:map')
})

it('bounds canvas dimensions and pixel allocation for large maps', async () => {
  const { canvas } = renderer()
  for (const size of [
    { width: 22000, height: 200 },
    { width: 20000, height: 20000 },
  ]) {
    await rasterizeMindMapSvg('<svg/>', size)
    expect(Math.max(canvas.width, canvas.height)).toBeLessThanOrEqual(8192)
    expect(canvas.width * canvas.height).toBeLessThanOrEqual(16_000_000)
  }
})

it('releases image URLs on decode failure and refuses invalid dimensions', async () => {
  const { revoke } = renderer(true)
  await expect(rasterizeMindMapSvg('<svg/>', { width: 10, height: 10 })).rejects.toThrow('decode')
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:map')
  await expect(rasterizeMindMapSvg('<svg/>', { width: Infinity, height: 10 })).rejects.toThrow(
    'dimensions',
  )
})
