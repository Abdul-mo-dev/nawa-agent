// One trusted, sandboxed engine per shell window, loaded by the first visible diagram.
let renderer: Promise<HTMLIFrameElement> | undefined

// Mermaid's responsive SVGs often specify width="100%". An external image
// needs intrinsic dimensions to stay legible at the diagram's designed scale.
export function mermaidImageSource(markup: string) {
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml')
  const svg = doc.querySelector('svg')
  if (!svg || svg.parentNode !== doc) throw new Error('Invalid diagram')
  const viewBox = svg
    .getAttribute('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number)
  if (!viewBox || viewBox.length !== 4 || !viewBox.every(Number.isFinite)) return markup
  const [, , width, height] = viewBox
  if (width <= 0 || height <= 0) return markup
  svg.setAttribute('width', String(width))
  svg.setAttribute('height', String(height))
  for (const size of ['width', 'height', 'max-width', 'max-height']) svg.style.removeProperty(size)
  return new XMLSerializer().serializeToString(svg)
}

function engine() {
  if (renderer) return renderer
  const frame = document.createElement('iframe')
  frame.className = 'chat-visual-engine'
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.title = 'Mermaid'
  frame.src = new URL('./chat-mermaid.html', document.baseURI).href
  renderer = new Promise<HTMLIFrameElement>((resolve, reject) => {
    const fail = () => {
      clearTimeout(timeout)
      frame.remove()
      renderer = undefined
      reject(new Error('Diagram engine unavailable'))
    }
    const timeout = window.setTimeout(fail, 15000)
    frame.onerror = fail
    frame.onload = () => {
      clearTimeout(timeout)
      resolve(frame)
    }
    document.body.appendChild(frame)
  })
  return renderer
}

export async function renderChatMermaid(source: string, dark: boolean, signal: AbortSignal) {
  if (source.length > 16000) throw new Error('Diagram too large')
  const frame = await engine()
  signal.throwIfAborted()
  return new Promise<string>((resolve, reject) => {
    const channel = new MessageChannel()
    const close = () => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', fail)
      channel.port1.close()
    }
    const fail = () => {
      close()
      reject(new Error('Diagram unavailable'))
    }
    const timeout = window.setTimeout(fail, 20000)
    channel.port1.onmessage = ({ data }) => {
      if (
        typeof data?.svg !== 'string' ||
        data.svg.length > 1000000 ||
        !/^\s*<svg(?:\s|>)/i.test(data.svg)
      )
        return fail()
      close()
      resolve(data.svg)
    }
    signal.addEventListener('abort', fail, { once: true })
    // Sandboxed frames deliberately have an opaque origin. Only this transferred
    // port can return a result for this instance.
    frame.contentWindow!.postMessage({ kind: 'nawa-mermaid', source, dark }, '*', [channel.port2])
  })
}
