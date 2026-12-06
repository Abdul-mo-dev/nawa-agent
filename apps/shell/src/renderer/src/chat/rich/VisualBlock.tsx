import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Lang } from '@nawa/i18n'
import { Icon } from '../../explorer/Icons'
import { staticHtmlDocument } from './visualDocument'
import { mermaidImageSource, renderChatMermaid } from './visualMermaid'
import './visual.css'

const labels = {
  en: {
    mermaid: 'Mermaid diagram',
    html: 'HTML preview',
    svg: 'SVG image',
    css: 'CSS',
    source: 'Source',
    expand: 'Expand preview',
    collapse: 'Collapse preview',
    loading: 'Rendering diagram…',
    error: 'Preview unavailable. The source is shown below.',
  },
  ja: {
    mermaid: 'Mermaid 図',
    html: 'HTML プレビュー',
    svg: 'SVG 画像',
    css: 'CSS',
    source: 'ソース',
    expand: 'プレビューを広げる',
    collapse: 'プレビューを縮める',
    loading: '図を描画中…',
    error: 'プレビューを表示できません。下にソースを表示します。',
  },
  ar: {
    mermaid: 'مخطط Mermaid',
    html: 'معاينة HTML',
    svg: 'صورة SVG',
    css: 'CSS',
    source: 'المصدر',
    expand: 'توسيع المعاينة',
    collapse: 'تصغير المعاينة',
    loading: 'جارٍ رسم المخطط…',
    error: 'تعذّرت المعاينة. يظهر المصدر أدناه.',
  },
}

type Props = { kind: 'mermaid' | 'html' | 'svg' | 'css'; source: string; css?: string; lang: Lang }

function darkTheme() {
  const explicit = document.documentElement.dataset.theme
  return (
    explicit === 'dark' ||
    (!explicit && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches)
  )
}

function useDark() {
  const [dark, setDark] = useState(darkTheme)
  useEffect(() => {
    const update = () => setDark(darkTheme())
    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    media?.addEventListener('change', update)
    return () => {
      observer.disconnect()
      media?.removeEventListener('change', update)
    }
  }, [])
  return dark
}

async function svgSource(
  kind: 'mermaid' | 'svg',
  source: string,
  dark: boolean,
  signal: AbortSignal,
) {
  if (kind === 'mermaid') return mermaidImageSource(await renderChatMermaid(source, dark, signal))
  if (source.length > 180000) throw new Error('Preview too large')
  const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement
  if (svg.localName !== 'svg') throw new Error('Invalid SVG')
  if (!svg.getAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  return new XMLSerializer().serializeToString(svg)
}

function Code({ text }: { text: string }) {
  return (
    <pre className="ai-md-pre" dir="ltr">
      <code>{text}</code>
    </pre>
  )
}

export function VisualBlock({ kind, source, css = '', lang }: Props) {
  const t = labels[lang]
  const host = useRef<HTMLElement>(null)
  const previewFrame = useRef<HTMLDivElement>(null)
  const htmlFrame = useRef<HTMLIFrameElement>(null)
  const previewId = useId()
  const [expanded, setExpanded] = useState(true)
  const dark = useDark()
  const [nearby, setNearby] = useState(false)
  const [image, setImage] = useState<{
    url?: string
    error?: boolean
    source: string
    kind: string
    dark: boolean
  }>()
  const [failedUrl, setFailedUrl] = useState('')
  useEffect(() => {
    if (kind !== 'mermaid' && kind !== 'svg') return
    if (!host.current || !window.IntersectionObserver) {
      setNearby(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearby(true)
          observer.disconnect()
        }
      },
      { rootMargin: '240px' },
    )
    observer.observe(host.current)
    return () => observer.disconnect()
  }, [kind])
  useEffect(() => {
    if (!nearby || (kind !== 'mermaid' && kind !== 'svg')) return
    const abort = new AbortController()
    let url: string | undefined
    void svgSource(kind, source, dark, abort.signal).then(
      (svg) => {
        if (abort.signal.aborted) return
        // SVG is an image, including for user-supplied SVG: no scripting,
        // interactive links, external resource loads or HTML integration.
        url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
        setImage({ url, source, kind, dark })
      },
      () => {
        if (!abort.signal.aborted) setImage({ error: true, source, kind, dark })
      },
    )
    return () => {
      abort.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [nearby, kind, source, dark])
  const doc = useMemo(() => {
    if (kind !== 'html') return undefined
    try {
      return staticHtmlDocument(source, css, dark, lang)
    } catch {
      return null
    }
  }, [kind, source, css, dark, lang])
  useEffect(() => {
    const frame = previewFrame.current
    const iframe = htmlFrame.current
    if (!doc || !expanded || !frame || !iframe) return

    const fit = () => {
      // The script-free sandbox grants the renderer access for layout measurements.
      const root = iframe.contentDocument?.documentElement
      if (!root || !frame.clientWidth) return
      // Measure from the base height so a long preview can also shrink after reflow.
      frame.style.removeProperty('height')
      frame.style.height = `${root.scrollHeight}px`
    }
    let content: Document | null = null
    const onLoad = () => {
      content?.removeEventListener('toggle', fit, true)
      content = iframe.contentDocument
      content?.addEventListener('toggle', fit, true)
      fit()
    }
    let width = 0
    let resizeFrame = 0
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width !== width) {
        width = entry.contentRect.width
        cancelAnimationFrame(resizeFrame)
        resizeFrame = requestAnimationFrame(fit)
      }
    })
    observer.observe(frame)
    iframe.addEventListener('load', onLoad)
    onLoad()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(resizeFrame)
      iframe.removeEventListener('load', onLoad)
      content?.removeEventListener('toggle', fit, true)
    }
  }, [doc, expanded])
  const current =
    image?.kind === kind && image.source === source && image.dark === dark ? image : undefined
  const error = doc === null || current?.error || (!!current?.url && failedUrl === current.url)
  const code = (
    <>
      <Code text={source} />
      {css && <Code text={css} />}
    </>
  )
  if (kind === 'css') return <Code text={source} />
  const resizeLabel = expanded ? t.collapse : t.expand
  return (
    <figure ref={host} className="chat-visual" aria-label={t[kind]}>
      <figcaption>
        {t[kind]}
        {kind === 'html' && doc && (
          <button
            type="button"
            className="rich-response-icon-button rich-response-disclosure"
            aria-label={resizeLabel}
            title={resizeLabel}
            aria-controls={previewId}
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            <Icon name="down" size={16} />
          </button>
        )}
      </figcaption>
      {error ? (
        <>
          <p role="status">{t.error}</p>
          {code}
        </>
      ) : (
        <>
          {kind === 'html' && doc && (
            <div className="chat-visual-frame" id={previewId} ref={previewFrame} hidden={!expanded}>
              <iframe
                ref={htmlFrame}
                className="chat-visual-html"
                title={t.html}
                sandbox="allow-same-origin"
                referrerPolicy="no-referrer"
                srcDoc={doc}
              />
            </div>
          )}
          {current?.url && (
            <img
              className="chat-visual-svg"
              src={current.url}
              alt={t[kind]}
              onError={() => setFailedUrl(current.url!)}
            />
          )}
          {kind === 'mermaid' && !current?.url && <p role="status">{t.loading}</p>}
          <details>
            <summary className="rich-response-icon-button" aria-label={t.source} title={t.source}>
              <Icon name="code" size={16} />
            </summary>
            {code}
          </details>
        </>
      )}
    </figure>
  )
}
