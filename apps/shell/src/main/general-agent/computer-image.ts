import { decodeStillImage, imageCanvasRuntime } from '../image-runtime'

export type Region = { x: number; y: number; width: number; height: number }

/** Convert only the approved region and report the transform needed to map clicks back to source pixels. */
export async function computerImage(data: string, region: Region | undefined, budget: number) {
  if (data.length > 32 * 1024 * 1024 || budget < 1024) return
  const source = await decodeStillImage(Buffer.from(data, 'base64'))
  const { x, y, width, height } = region ?? {
    x: 0,
    y: 0,
    width: source.width,
    height: source.height,
  }
  if (
    ![x, y, width, height].every(Number.isSafeInteger) ||
    x < 0 ||
    y < 0 ||
    width <= 0 ||
    height <= 0 ||
    x + width > source.width ||
    y + height > source.height
  )
    return
  const runtime = await imageCanvasRuntime()
  const ratio = Math.min(1, 1536 / width, 1536 / height)
  const out = runtime.createCanvas(
    Math.max(1, Math.round(width * ratio)),
    Math.max(1, Math.round(height * ratio)),
  )
  const context = out.getContext('2d')
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, x, y, width, height, 0, 0, out.width, out.height)
  const jpeg = await out.encode('jpeg', 85)
  if (jpeg.length > budget) return
  return {
    data: jpeg.toString('base64'),
    bytes: jpeg.length,
    transform: {
      sourceWidth: source.width,
      sourceHeight: source.height,
      x,
      y,
      width,
      height,
      outputWidth: out.width,
      outputHeight: out.height,
    },
  }
}
