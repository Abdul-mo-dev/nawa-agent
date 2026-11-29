/** Rasterize only the self-contained SVG produced by MindMapCard. */
export async function rasterizeMindMapSvg(
  svg: string,
  size: { width: number; height: number },
): Promise<{ dataUrl: string; width: number; height: number; blob: Blob }> {
  if (
    !Number.isFinite(size.width) ||
    !Number.isFinite(size.height) ||
    size.width <= 0 ||
    size.height <= 0
  )
    throw new Error('Invalid map dimensions')
  // Wide, valid trees must also fit browser canvas dimensions and pixel budgets.
  const scale = Math.min(
    2,
    8192 / Math.max(size.width, size.height),
    Math.sqrt(16_000_000 / (size.width * size.height)),
  )
  const width = Math.max(1, Math.floor(size.width * scale))
  const height = Math.max(1, Math.floor(size.height * scale))
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('Could not decode map SVG'))
      image.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas is unavailable')
    context.drawImage(image, 0, 0, width, height)
    const dataUrl = canvas.toDataURL('image/png')
    if (!dataUrl.startsWith('data:image/png;')) throw new Error('Could not encode map PNG')
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (value) => (value ? resolve(value) : reject(new Error('Could not encode map PNG'))),
        'image/png',
      ),
    )
    return { dataUrl, width, height, blob }
  } finally {
    URL.revokeObjectURL(url)
  }
}
