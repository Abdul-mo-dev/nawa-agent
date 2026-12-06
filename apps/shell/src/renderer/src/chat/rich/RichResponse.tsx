import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { OPENABLE_FILE_EXTENSIONS } from '@nawa/file-formats'
import { Markdown, type MarkdownNav, type MarkdownReference } from '@nawa/ui'
import type { Lang } from '@nawa/i18n'
import { parseCsv } from '@nawa/xlsx-gateway/gateway/csv-parse'
import type { ChatArtifactPreview, ChatArtifactScope } from '../../../../shared/chat-artifacts'
import { DocumentIcon, Icon } from '../../explorer/Icons'
import { VisualBlock } from './VisualBlock'
import { externalUrl, fileReference, rasterDataUrl, splitResponse } from './rich-response'
import { richResponseLabels } from './rich-response-labels'
import { RecordedResultsContext } from '../results/recorded-results-context'
import './rich-response.css'

type Labels = (typeof richResponseLabels)[Lang]
interface FileProps {
  name: string
  reference: string
  scope?: ChatArtifactScope
  filesReady: boolean
  lang: Lang
}

function WebLink({ url, label, t }: { url: URL; label: string; t: Labels }) {
  const [failed, setFailed] = useState(false)
  const open = () => {
    setFailed(false)
    void window.nawaChatArtifacts.openExternal(url.href).catch(() => setFailed(true))
  }
  return (
    <>
      <a
        className="ai-md-nav rich-response-link"
        href={url.href}
        title={url.href}
        target="_blank"
        rel="noopener noreferrer"
        draggable={false}
        onClick={(event) => {
          event.preventDefault()
          open()
        }}
        onAuxClick={(event) => {
          event.preventDefault()
          if (event.button === 1) open()
        }}
      >
        {label}
      </a>
      {failed && (
        <span role="status" className="rich-response-note">
          {' '}
          {t.failedLink}
        </span>
      )}
    </>
  )
}

function ResponseImage({
  src,
  alt,
  lang,
  remote,
}: {
  src: string
  alt: string
  lang: Lang
  remote?: URL
}) {
  const t = richResponseLabels[lang]
  const [requested, setRequested] = useState(false)
  const [failed, setFailed] = useState(false)
  if (remote && remote.protocol !== 'https:') {
    return <WebLink url={remote} label={alt || t.externalImage} t={t} />
  }
  if (remote && !requested) {
    const label = `${t.load} ${remote.host}${alt ? ` · ${alt}` : ''}`
    return (
      <button
        type="button"
        className="rich-response-load"
        aria-label={label}
        title={label}
        onClick={() => setRequested(true)}
      >
        <Icon name="download" size={16} />
        <span>
          <bdi>{remote.host}</bdi>
          {alt && <> · {alt}</>}
        </span>
      </button>
    )
  }
  if (failed) {
    return (
      <span className="rich-response-note" role="status">
        {t.failedImage} {alt}
        {remote && (
          <>
            {' '}
            <WebLink url={remote} label={t.externalImage} t={t} />
          </>
        )}
      </span>
    )
  }
  return (
    <img
      className="rich-response-image"
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  )
}

function useFilePreview(scope: ChatArtifactScope | undefined, reference: string, enabled: boolean) {
  const [preview, setPreview] = useState<ChatArtifactPreview>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const { mode, chatId, messageId } = scope ?? {}
  useEffect(() => {
    let live = true
    setPreview(undefined)
    setFailed(false)
    if (enabled) {
      if (!mode || !chatId || !messageId || !window.nawaChatArtifacts) {
        setFailed(true)
      } else {
        void window.nawaChatArtifacts.preview({ mode, chatId, messageId }, reference).then(
          (next) => {
            if (live) setPreview(next)
          },
          () => {
            if (live) setFailed(true)
          },
        )
      }
    }
    return () => {
      live = false
    }
  }, [mode, chatId, messageId, reference, enabled, attempt])
  return { preview, failed, retry: () => setAttempt((n) => n + 1) }
}

function FileStatus({ failed, retry, t }: { failed: boolean; retry: () => void; t: Labels }) {
  return (
    <span className="rich-response-note" role="status">
      {failed ? t.unavailable : t.loading}
      {failed && (
        <button
          className="rich-response-icon-button rich-response-retry"
          type="button"
          aria-label={t.retry}
          title={t.retry}
          onClick={retry}
        >
          <Icon name="refresh" size={16} />
        </button>
      )}
    </span>
  )
}

function TextFilePreview({ name, source, lang }: { name: string; source: string; lang: Lang }) {
  const rows = useMemo(() => {
    if (!/\.(csv|tsv)$/i.test(name)) return
    try {
      return parseCsv(source, /\.tsv$/i.test(name) ? '\t' : undefined)
    } catch {
      return
    }
  }, [source, name])
  const t = richResponseLabels[lang]
  if (rows?.length) {
    const limited = rows.slice(0, 50)
    const clipped =
      rows.length > limited.length ||
      limited.some((row) => row.length > 16 || row.slice(0, 16).some((cell) => cell.length > 1000))
    return (
      <div className="rich-response-filecontent">
        {clipped && <span className="rich-response-note">{t.truncated}</span>}
        <div className="ai-md-table-wrap">
          <table className="ai-md-table" aria-label={name}>
            <tbody>
              {limited.map((row, i) => (
                <tr key={i}>
                  {row.slice(0, 16).map((cell, j) => (
                    <td key={j}>{cell.length > 1000 ? cell.slice(0, 1000) + '…' : cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    )
  }
  const excerpt = source.slice(0, 48000).split('\n', 300).join('\n')
  return (
    <div className="rich-response-filecontent">
      {excerpt.length < source.length && <span className="rich-response-note">{t.truncated}</span>}
      {/\.(md|markdown)$/i.test(name) ? (
        <Markdown text={excerpt} />
      ) : (
        <pre className="ai-md-pre" dir="ltr">
          <code>{excerpt}</code>
        </pre>
      )}
    </div>
  )
}

function PreviewBody({ preview, lang }: { preview: ChatArtifactPreview; lang: Lang }) {
  if (preview.kind === 'image')
    return <ResponseImage src={preview.dataUrl} alt={preview.name} lang={lang} />
  if (preview.kind === 'file')
    return <span className="rich-response-note">{richResponseLabels[lang].fileOnly}</span>
  if (preview.kind === 'text') {
    if (/\.css$/i.test(preview.name))
      return <VisualBlock kind="css" source={preview.source} lang={lang} />
    return <TextFilePreview name={preview.name} source={preview.source} lang={lang} />
  }
  return <VisualBlock kind={preview.kind} source={preview.source} lang={lang} />
}

export function FileArtifact({
  name,
  reference,
  scope,
  filesReady,
  lang,
  initiallyOpen = true,
  openable,
}: FileProps & { initiallyOpen?: boolean; openable?: boolean }) {
  const t = richResponseLabels[lang]
  const [open, setOpen] = useState(initiallyOpen)
  const [openError, setOpenError] = useState(false)
  const bodyId = useId()
  const [host, visible] = useNearViewport<HTMLElement>()
  const { preview, failed, retry } = useFilePreview(scope, reference, open && filesReady && visible)
  const extension = /\.([^.\\/]+)$/.exec(reference)?.[1]?.toLowerCase() ?? ''
  const fileName = name || reference
  const canOpen =
    scope &&
    filesReady &&
    openable !== false &&
    (preview?.canOpen ?? OPENABLE_FILE_EXTENSIONS.includes(extension))
  const toggleLabel = open ? t.close : t.preview
  return (
    <section ref={host} className="rich-response-artifact" data-chat-artifact aria-label={fileName}>
      <div className="rich-response-filebar">
        <button
          type="button"
          className="rich-response-filebutton"
          aria-label={fileName}
          title={canOpen ? t.open : undefined}
          disabled={!canOpen}
          onClick={() => {
            const artifacts = window.nawaChatArtifacts
            if (!scope || !artifacts) {
              setOpenError(true)
              return
            }
            setOpenError(false)
            void artifacts.open(scope, reference).catch(() => setOpenError(true))
          }}
        >
          <DocumentIcon ext={extension} size={28} showExtension />
          <span className="rich-response-filetitle">
            <strong dir="auto">{fileName}</strong>
            {name && name !== reference && (
              <bdi className="rich-response-filename">{reference}</bdi>
            )}
          </span>
        </button>
        <button
          type="button"
          className="rich-response-icon-button rich-response-disclosure"
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-controls={bodyId}
          aria-expanded={open}
          disabled={!filesReady}
          onClick={() => setOpen((value) => !value)}
        >
          <Icon name="down" size={16} />
        </button>
      </div>
      {openError && (
        <span role="status" className="rich-response-note">
          {t.openFailed}
        </span>
      )}
      <div id={bodyId} className="rich-response-artifact-body" hidden={!open}>
        {open && (
          <>
            {preview && preview.kind !== 'file' && (
              <span className="rich-response-note">{t.current}</span>
            )}
            {preview ? (
              <PreviewBody preview={preview} lang={lang} />
            ) : (
              <FileStatus failed={failed} retry={retry} t={t} />
            )}
          </>
        )}
      </div>
    </section>
  )
}

function RecordedFileLink({ name, reference, scope, filesReady, lang }: FileProps) {
  const [failed, setFailed] = useState(false)
  const t = richResponseLabels[lang]
  return (
    <>
      <button
        type="button"
        className="rich-response-link"
        title={reference}
        disabled={!filesReady}
        onClick={() => {
          if (!scope || !window.nawaChatArtifacts) return
          setFailed(false)
          void window.nawaChatArtifacts.open(scope, reference).catch(() => setFailed(true))
        }}
      >
        {name || reference}
      </button>
      {failed && (
        <span role="status" className="rich-response-note">
          {' '}
          {t.openFailed}
        </span>
      )}
    </>
  )
}

/** Defer filesystem IPC for items in offscreen or hidden history. */
function useNearViewport<Element extends HTMLElement>() {
  const host = useRef<Element>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const target = host.current
    if (!target || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '100px' },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [])
  return [host, visible] as const
}

function LocalImage({
  name,
  reference,
  scope,
  filesReady,
  lang,
  standalone,
  expand,
}: FileProps & { standalone: boolean; expand: () => void }) {
  const [host, visible] = useNearViewport<HTMLSpanElement>()
  const { preview, failed, retry } = useFilePreview(scope, reference, filesReady && visible)
  const t = richResponseLabels[lang]
  return (
    <>
      <span ref={host} className="rich-response-image-host">
        {!preview && <FileStatus failed={failed} retry={retry} t={t} />}
        {preview?.kind === 'image' && (
          <ResponseImage src={preview.dataUrl} alt={name || preview.name} lang={lang} />
        )}
        {preview && preview.kind !== 'image' && !(standalone && preview.kind === 'svg') && (
          <button type="button" className="rich-response-load" onClick={expand}>
            <Icon name="down" size={16} />
            <span>{name || t.preview}</span>
          </button>
        )}
      </span>
      {standalone && preview?.kind === 'svg' && (
        <VisualBlock kind="svg" source={preview.source} lang={lang} />
      )}
    </>
  )
}

function ResponseMarkdown({ text, lang, scope, filesReady = true, nav }: Props) {
  const t = richResponseLabels[lang]
  const recorded = useContext(RecordedResultsContext)
  const [selected, setSelected] = useState<{ reference: string; name: string }>()
  const renderReference = useCallback(
    ({ label, href, image, standalone }: MarkdownReference) => {
      const web = externalUrl(href)
      if (web) {
        if (image)
          return <ResponseImage key={href} src={web.href} alt={label} lang={lang} remote={web} />
        const link = <WebLink key={href} url={web} label={label} t={t} />
        return standalone ? <p>{link}</p> : link
      }
      if (image && rasterDataUrl(href))
        return <ResponseImage key={href} src={href} alt={label} lang={lang} />
      const reference = fileReference(href)
      if (!reference || !scope) return
      const expand = () =>
        setSelected((current) =>
          current?.reference === reference ? undefined : { reference, name: label },
        )
      const props = { reference, name: label, scope, filesReady, lang }
      const key = JSON.stringify([scope.mode, scope.chatId, scope.messageId, reference])
      if (image) return <LocalImage key={key} {...props} standalone={standalone} expand={expand} />
      const result = recorded?.find(scope, reference)
      if (result) {
        const link = (
          <RecordedFileLink
            {...props}
            reference={result.reference}
            filesReady={filesReady && result.available}
          />
        )
        return standalone ? <p key={key}>{link}</p> : link
      }
      if (standalone) return <FileArtifact key={key} {...props} />
      return (
        <button
          type="button"
          className="rich-response-link"
          title={reference}
          aria-expanded={selected?.reference === reference}
          onClick={expand}
        >
          {label}
        </button>
      )
    },
    [lang, t, scope, filesReady, selected?.reference, recorded],
  )
  return (
    <>
      <Markdown text={text} nav={nav} renderReference={renderReference} />
      {selected && !(scope && recorded?.find(scope, selected.reference)) && (
        <FileArtifact
          key={selected.reference}
          {...selected}
          scope={scope}
          filesReady={filesReady}
          lang={lang}
        />
      )}
    </>
  )
}

interface Props {
  text: string
  lang: Lang
  scope?: ChatArtifactScope
  filesReady?: boolean
  nav?: MarkdownNav
}

/** Only assistant response text enters this renderer. Tool results and user messages stay literal. */
export function RichResponse(props: Props) {
  const parts = useMemo(() => splitResponse(props.text), [props.text])
  return (
    <div className="rich-response" data-chat-rich-response>
      {parts.map((part) => (
        <Fragment key={part.start}>
          {part.kind === 'markdown' ? (
            <ResponseMarkdown {...props} text={part.source} />
          ) : part.kind === 'code' ? (
            <pre className="ai-md-pre" dir="ltr">
              <code>{part.source}</code>
            </pre>
          ) : (
            <VisualBlock
              kind={part.kind}
              source={part.source}
              css={'css' in part ? part.css : undefined}
              lang={props.lang}
            />
          )}
        </Fragment>
      ))}
    </div>
  )
}
