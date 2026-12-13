import { useEffect, useId, useRef, useState } from 'react'
import type {
  LocalEngineRelease,
  LocalModelFile,
  LocalModelsSnapshot,
  RemoteModelFile,
} from '../../../shared/local-models-api'
import type { ModelCopy } from './LocalProfileEditor'

interface DownloadedRepo {
  key: string
  files: LocalModelFile[]
  bytes: number
}

export function ModelDownloads({
  snapshot,
  copy,
  busy,
  downloading,
  perform,
  download,
  assign,
  remove,
}: {
  snapshot: LocalModelsSnapshot | null
  copy: ModelCopy
  busy: boolean
  downloading: boolean
  perform(work: () => Promise<void>): Promise<void>
  download(work: () => Promise<void>): void
  assign(path: string, profileId: string): void
  remove(path: string): void
}) {
  const id = useId()
  const [query, setQuery] = useState(''),
    [repository, setRepository] = useState(''),
    [repositories, setRepositories] = useState<string[]>([])
  const [files, setFiles] = useState<RemoteModelFile[]>([]),
    [remoteFile, setRemoteFile] = useState('')
  const [release, setRelease] = useState<LocalEngineRelease | null>(null),
    [asset, setAsset] = useState('')
  const [openRepo, setOpenRepo] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const repositoryRef = useRef('')
  const loadSequence = useRef(0)
  const size = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(2)} GiB`
  const repoKeyOf = (file: LocalModelFile) => {
    if (file.repository) return file.repository
    const parts = file.path.split(/[\\/]/).filter(Boolean),
      at = parts.lastIndexOf('models'),
      rest = at >= 0 ? parts.slice(at + 1) : parts
    return rest.length >= 2 ? `${rest[0]}/${rest[1]}` : (rest[0] ?? file.name)
  }
  const repos: DownloadedRepo[] = []
  for (const file of snapshot?.models ?? []) {
    const key = repoKeyOf(file),
      repo = repos.find((item) => item.key === key)
    if (repo) {
      repo.files.push(file)
      repo.bytes += file.bytes
    } else repos.push({ key, files: [file], bytes: file.bytes })
  }
  repos.sort((a, b) => a.key.localeCompare(b.key))
  for (const repo of repos) repo.files.sort((a, b) => a.name.localeCompare(b.name))
  const effectiveOpen = openRepo ?? repos[0]?.key ?? ''
  const fetchFiles = async (repo: string) => {
    const sequence = ++loadSequence.current,
      values = await window.nawaLocalModels.modelFiles(repo)
    if (sequence !== loadSequence.current) return
    setFiles(values)
    setRemoteFile(values[0]?.name ?? '')
  }
  const loadFiles = (repo: string) => perform(() => fetchFiles(repo))
  useEffect(() => {
    repositoryRef.current = repository
  }, [repository])
  // Search as the user types (debounced); replies for superseded queries and
  // file lists are dropped so a slow answer never overwrites a newer one.
  useEffect(() => {
    const value = query.trim()
    if (value.length < 2) {
      loadSequence.current++
      setRepositories([])
      setSearching(false)
      setFiles([])
      setRemoteFile('')
      return
    }
    let cancelled = false
    setSearching(true)
    const timer = setTimeout(() => {
      void window.nawaLocalModels
        .searchModels(value)
        .then(async (repos) => {
          if (cancelled) return
          setRepositories(repos)
          setSearching(false)
          const next = repos.includes(repositoryRef.current)
            ? repositoryRef.current
            : (repos[0] ?? '')
          if (next !== repositoryRef.current) {
            setRepository(next)
            setFiles([])
            setRemoteFile('')
          }
          if (!next) return
          try {
            await fetchFiles(next)
          } catch {
            if (!cancelled) {
              setFiles([])
              setRemoteFile('')
            }
          }
        })
        .catch(() => {
          if (!cancelled) setSearching(false)
        })
    }, 400)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // fetchFiles reads the latest bridge call each run; query drives the search.
  }, [query])
  const downloadMore = (repo: string) => {
    setRepositories((current) => (current.includes(repo) ? current : [repo, ...current]))
    setRepository(repo)
    void loadFiles(repo)
    requestAnimationFrame(() =>
      document.getElementById(`${id}-files`)?.scrollIntoView({ block: 'nearest' }),
    )
  }
  const isDownloaded = (file: RemoteModelFile) =>
    (snapshot?.models ?? []).some(
      (downloaded) =>
        downloaded.name === file.name.split('/').pop() &&
        downloaded.path.replace(/\\/g, '/').endsWith(`/${file.name}`),
    )
  return (
    <div className="lm-download-tools">
      <section aria-label={copy.downloadModels}>
        <h4>{copy.downloadModels}</h4>
        <p className="lm-hint">{copy.downloadHelp}</p>
        <label className="lm-field">
          <span>{copy.query}</span>
          <input
            className="set-input"
            aria-label={copy.query}
            dir="ltr"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {searching && (
            <small className="lm-field-hint" role="status">
              {copy.searching}
            </small>
          )}
        </label>
        <div className="lm-download-picker">
          <label className="lm-field">
            <span>{copy.searchResults}</span>
            <select
              className="set-input"
              aria-label={copy.searchResults}
              size={8}
              value={repository}
              disabled={!repositories.length}
              onChange={(e) => {
                setRepository(e.target.value)
                setFiles([])
                setRemoteFile('')
                void loadFiles(e.target.value)
              }}
            >
              {repositories.length ? (
                repositories.map((repo) => (
                  <option key={repo} value={repo}>
                    {repo}
                  </option>
                ))
              ) : (
                <option value="">{searching ? copy.searching : copy.noResults}</option>
              )}
            </select>
          </label>
          <label className="lm-field">
            <span>{copy.file}</span>
            <select
              className="set-input"
              id={`${id}-files`}
              aria-label={copy.file}
              size={8}
              value={remoteFile}
              disabled={!files.length}
              onChange={(e) => setRemoteFile(e.target.value)}
            >
              {files.length ? (
                files.map((file) => (
                  <option key={file.name} value={file.name}>
                    {file.name} · {size(file.bytes)}
                    {isDownloaded(file) ? ` · ${copy.alreadyDownloaded}` : ''}
                  </option>
                ))
              ) : (
                <option value="">{copy.noFiles}</option>
              )}
            </select>
          </label>
        </div>
        <div className="lm-actions">
          <button
            type="button"
            className="set-btn primary"
            disabled={busy || downloading || !remoteFile}
            onClick={() => {
              const file = files.find((f) => f.name === remoteFile)
              if (file) {
                setOpenRepo(file.repository)
                download(() =>
                  window.nawaLocalModels.downloadModel(file.repository, file.revision, file.name),
                )
              }
            }}
          >
            {copy.download}
          </button>
          {!!remoteFile && (
            <span className="lm-hint">
              <bdi>
                {repository} · {remoteFile}
              </bdi>
            </span>
          )}
        </div>
      </section>
      <section className="lm-library-block" aria-label={copy.library}>
        <h5>{copy.library}</h5>
        {!repos.length && <p className="lm-hint">{copy.noModels}</p>}
        {repos.map((repo) => {
          const open = effectiveOpen === repo.key
          return (
            <div className="lm-repo-card" key={repo.key}>
              <button
                type="button"
                className="lm-repo-head"
                aria-expanded={open}
                onClick={() => setOpenRepo(open ? '' : repo.key)}
              >
                <strong>
                  <bdi>{repo.key}</bdi>
                </strong>
                <span>
                  {repo.files.length} · {size(repo.bytes)}
                </span>
                <span aria-hidden="true">{open ? '▾' : '▸'}</span>
              </button>
              {open && (
                <div className="lm-repo-body">
                  {repo.files.map((file) => (
                    <div className="lm-repo-file" key={file.path}>
                      <span className="lm-repo-file-name">
                        <bdi>{file.name}</bdi>
                        <small> · {size(file.bytes)}</small>
                      </span>
                      <span className="lm-repo-file-actions">
                        <button
                          type="button"
                          className="set-btn"
                          disabled={busy}
                          onClick={() => assign(file.path, '')}
                        >
                          {copy.useModelFile}
                        </button>
                        <button
                          type="button"
                          className="set-btn danger"
                          disabled={busy || downloading}
                          onClick={() => remove(file.path)}
                        >
                          {copy.deleteModel}
                        </button>
                      </span>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="set-btn"
                    disabled={busy}
                    onClick={() => downloadMore(repo.key)}
                  >
                    {copy.downloadMore}
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </section>
      <section className="lm-engine-download" aria-label={copy.downloadEngine}>
        <h4>{copy.downloadEngine}</h4>
        <p className="lm-hint">{copy.engineHelp}</p>
        <button
          type="button"
          className="set-btn"
          disabled={busy || downloading}
          onClick={() =>
            void perform(async () => {
              const next = await window.nawaLocalModels.releases()
              setRelease(next)
              setAsset(String(next.assets[0]?.id ?? ''))
            })
          }
        >
          {copy.releases}
        </button>
        {release && (
          <>
            <p>
              {release.tag}
              {release.prerelease ? ` · ${copy.prerelease}` : ''}
            </p>
            {release.assets.length ? (
              <div className="lm-input-action">
                <select
                  className="set-input"
                  aria-label={copy.engine}
                  value={asset}
                  disabled={downloading}
                  onChange={(e) => setAsset(e.target.value)}
                >
                  {release.assets.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {size(item.bytes)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="set-btn"
                  disabled={busy || downloading || !asset}
                  onClick={() =>
                    download(() => window.nawaLocalModels.installEngine(Number(asset)))
                  }
                >
                  {copy.install}
                </button>
              </div>
            ) : (
              <p>{copy.noAssets}</p>
            )}
          </>
        )}
      </section>
      {snapshot && (
        <div className="lm-storage">
          <span>
            {copy.storage}: <bdi>{snapshot.directory}</bdi>
          </span>
          <button
            type="button"
            className="set-btn"
            onClick={() => void perform(() => window.nawaLocalModels.revealDirectory())}
          >
            {copy.openFolder}
          </button>
        </div>
      )}
      <p className="lm-hint">{copy.localOnly}</p>
    </div>
  )
}
