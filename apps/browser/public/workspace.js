// Modified for Nawa: product branding and upgrade compatibility.
const $ = (id) => document.getElementById(id)
const el = (tag, text, className) => {
  const n = document.createElement(tag)
  if (text !== undefined) n.textContent = text
  if (className) n.className = className
  return n
}
let eventStream
const editorSubscribers = new Map(),
  editorEvents = new Map()
let dialogQueue = Promise.resolve()
function connectEvents() {
  eventStream?.close()
  eventStream = new EventSource('/api/events')
  eventStream.onmessage = (event) => {
    const packet = JSON.parse(event.data)
    if (!packet.tabId) {
      notify(
        'The editor connection missed events. Preserve unsaved work, then reload the affected files.',
        true,
      )
      return
    }
    const subscriber = editorSubscribers.get(packet.tabId)
    if (subscriber) subscriber(packet)
    else {
      const waiting = editorEvents.get(packet.tabId) ?? []
      waiting.push(packet)
      if (waiting.length > 32) waiting.shift()
      editorEvents.set(packet.tabId, waiting)
    }
  }
  eventStream.onopen = () => {
    if (!$('connection-dot').classList.contains('ready')) {
      setConnected(true)
      notify('Connection restored.')
    }
  }
  eventStream.onerror = () => {
    setConnected(false, 'Reconnecting…')
    notify(
      'The local service connection was interrupted. Keep your editor tabs open while it reconnects.',
      true,
    )
  }
}
let csrf = '',
  status = {},
  mounts = [],
  currentMount = null,
  currentFolder = '',
  entries = [],
  tabs = [],
  active = null,
  modalResolve = null
let folderLoadVersion = 0
let visibleCount = 0
let loadingFolder = false
let folderError = ''
let kinds = {}

const extension = (name) => (name.includes('.') ? name.split('.').pop().toLowerCase() : '')
const base = (name) => name.split('/').pop()
const parentPath = (name) => (name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '')
const query = (mount, path) => `?${new URLSearchParams({ mount, path })}`
function notify(message = '', error = false) {
  $('notice').parentElement.hidden = !message
  $('notice').textContent = message
  $('notice').parentElement.classList.toggle('error', error)
}
async function api(route, { method = 'GET', data, raw, headers = {} } = {}) {
  const response = await fetch(route, {
    method,
    credentials: 'same-origin',
    headers: {
      ...(method !== 'GET' ? { 'X-Nawa-CSRF': csrf } : {}),
      ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: data !== undefined ? JSON.stringify(data) : raw,
  })
  const result = await response.json()
  if (!response.ok) {
    const error = new Error(result.error ?? 'The request failed.')
    error.code = result.code
    throw error
  }
  return result
}
function action(fn) {
  return async (...args) => {
    try {
      return await fn(...args)
    } catch (error) {
      notify(error.message, true)
    }
  }
}
function button(text, fn, primary = false) {
  const b = el('button', text, primary ? 'primary' : '')
  b.type = 'button'
  b.addEventListener('click', action(fn))
  return b
}
function modal(title, build) {
  if (modalResolve) {
    modalResolve(null)
    modalResolve = null
    $('modal').close()
  }
  $('modal-title').textContent = title
  $('modal-body').replaceChildren()
  $('modal-actions').replaceChildren()
  $('modal-error').textContent = ''
  return new Promise((resolve) => {
    modalResolve = resolve
    const done = (value) => {
      $('modal').close()
      modalResolve = null
      resolve(value)
    }
    const submit = (label, fn, primary = true) => {
      const b = button(
        label,
        async () => {
          b.disabled = true
          $('modal-error').textContent = ''
          try {
            await fn(done)
          } catch (error) {
            $('modal-error').textContent = error.message
          } finally {
            b.disabled = false
          }
        },
        primary,
      )
      $('modal-actions').append(b)
      return b
    }
    build({ body: $('modal-body'), done, submit })
    $('modal').showModal()
    setTimeout(() => $('modal-body').querySelector('input,select,button')?.focus(), 0)
  })
}
$('modal-close').onclick = () => {
  $('modal').close()
  modalResolve?.(null)
  modalResolve = null
}
$('modal').addEventListener('cancel', () => {
  modalResolve?.(null)
  modalResolve = null
})
$('modal-form').addEventListener('submit', (e) => {
  e.preventDefault()
  $('modal-actions').querySelector('.primary')?.click()
})
function field(body, title, input) {
  input.setAttribute('aria-label', title)
  const label = el('label', undefined, 'form-field')
  label.append(el('span', title), input)
  body.append(label)
  return input
}
function setConnected(ready, label = 'Connected to this computer') {
  $('connection-status').textContent = label
  $('connection-dot').classList.toggle('ready', ready)
  $('reconnect').hidden = ready || label === 'Reconnecting…'
  $('mount-top').disabled = !ready
  $('refresh').disabled = !ready
}
async function connect() {
  $('reconnect').disabled = true
  try {
    await connectWorkspace()
    if (!csrf) setConnected(false, 'Disconnected')
  } catch (error) {
    setConnected(false, 'Disconnected')
    notify(error.message, true)
  } finally {
    $('reconnect').disabled = false
  }
}
async function connectWorkspace() {
  const token = new URLSearchParams(location.hash.slice(1)).get('token')
  if (token) {
    history.replaceState(null, '', location.pathname)
    ;({ csrf } = await api('/api/session', { method: 'POST', data: { token } }))
  } else {
    try {
      ;({ csrf } = await api('/api/session'))
    } catch {
      await modal('Connect to Nawa', ({ body, submit }) => {
        body.append(
          el(
            'p',
            'Paste the connection token from the URL printed in the Nawa console, or open that complete URL in this browser.',
          ),
        )
        const input = field(body, 'Connection token', el('input'))
        input.type = 'password'
        input.autocomplete = 'off'
        submit('Connect', async (done) => {
          ;({ csrf } = await api('/api/session', {
            method: 'POST',
            data: { token: input.value.trim() },
          }))
          done(true)
        })
      })
      if (!csrf) return
    }
  }
  status = await api('/api/status')
  kinds = status.editorKinds ?? {}
  await refreshMounts()
  if (status.mode !== 'source-only') connectEvents()
  setConnected(true)
  notify()
  $('mode-note').hidden = status.mode !== 'source-only'
  $('mode-note').textContent = 'Text editing only. Open Office documents in the desktop app.'
}
async function refreshMounts() {
  mounts = await api('/api/mounts')
  if (!mounts.some((m) => m.id === currentMount)) {
    currentMount = mounts[0]?.id ?? null
    currentFolder = ''
    $('filter').value = ''
  }
  renderMounts()
  await loadFolder()
}
function renderMounts() {
  $('mounts').replaceChildren()
  document.querySelector('.sidebar').hidden = !mounts.length
  for (const mount of mounts) {
    const row = el('div', undefined, `mount-row ${mount.id === currentMount ? 'selected' : ''}`)
    const open = button(mount.name, async () => {
      currentMount = mount.id
      currentFolder = ''
      $('filter').value = ''
      activate(null)
      renderMounts()
      await loadFolder()
      $('folder-title').focus()
    })
    open.className = 'mount-button'
    open.title = mount.root
    if (mount.id === currentMount) open.setAttribute('aria-current', 'location')
    if (mount.readOnly) open.append(el('span', 'Read-only', 'readonly'))
    const remove = button('×', async () => {
      if (tabs.some((t) => t.mount === mount.id))
        throw new Error('Close all tabs using this folder before unmounting it.')
      if (!confirm(`Unmount “${mount.name}”? The files will not be deleted.`)) return
      await api(`/api/mounts/${mount.id}`, { method: 'DELETE' })
      await refreshMounts()
    })
    remove.className = 'icon-button'
    remove.title = 'Unmount folder'
    remove.setAttribute('aria-label', 'Unmount ' + mount.name)
    row.append(open, remove)
    $('mounts').append(row)
  }
}
async function mountFolder() {
  const result = await modal('Mount a local folder', ({ body, submit }) => {
    body.append(
      el('p', 'Choose a folder on the computer running Nawa. Saving updates the original files.'),
    )
    const input = field(body, 'Windows folder path', el('input'))
    input.placeholder = 'C:\\Users\\You\\Documents'
    body.append(
      el(
        'p',
        'Nawa can access this folder and its subfolders. Links and junctions are blocked.',
        'form-help',
      ),
    )
    submit('Cancel', (done) => done(null), false)
    if (status.nativeFolderPicker)
      submit(
        'Browse computer…',
        async (done) => {
          const mounted = await api('/api/mounts/pick', { method: 'POST', data: {} })
          if (mounted) done(mounted)
        },
        false,
      )
    submit('Mount folder', async (done) =>
      done(await api('/api/mounts', { method: 'POST', data: { path: input.value.trim() } })),
    )
  })
  if (result) {
    $('filter').value = ''
    currentMount = result.id
    currentFolder = ''
    activate(null)
    await refreshMounts()
    $('folder-title').focus()
  }
}
async function loadFolder() {
  const version = ++folderLoadVersion
  const mount = currentMount
  const folder = currentFolder
  // A stale row must not stay clickable while actions already target the new
  // mount. Publish the new location immediately, then fill its own listing.
  entries = []
  loadingFolder = !!mount
  folderError = ''
  renderFiles()
  if (!mount) return
  let listing = []
  try {
    listing = await api('/api/tree' + query(mount, folder))
  } catch (error) {
    if (version !== folderLoadVersion) return
    folderError = error.message
  }
  // Navigation may finish out of order. A previous folder must never publish
  // entries under the newly selected mount's actions and breadcrumbs.
  if (version !== folderLoadVersion || mount !== currentMount || folder !== currentFolder) return
  entries = listing
  loadingFolder = false
  renderFiles()
}
function renderFiles() {
  const mount = mounts.find((m) => m.id === currentMount)
  $('folder-title').textContent = mount ? base(currentFolder) || mount.name : 'Open a local folder'
  $('filter').hidden = !mount
  $('filter').disabled = !!folderError
  const filter = $('filter').value.trim().toLowerCase()
  const visible = filter
    ? entries.filter((entry) => entry.name.toLowerCase().includes(filter))
    : entries
  visibleCount = visible.length
  $('file-list').setAttribute('aria-busy', String(loadingFolder))
  updateToolbar()
  $('breadcrumbs').replaceChildren()
  if (mount) {
    const crumbs = [{ name: mount.name, path: '' }]
    let at = ''
    for (const part of currentFolder.split('/').filter(Boolean)) {
      at = at ? `${at}/${part}` : part
      crumbs.push({ name: part, path: at })
    }
    crumbs.slice(0, -1).forEach((crumb, i) => {
      if (i) $('breadcrumbs').append(el('span', '/'))
      $('breadcrumbs').append(
        button(crumb.name, async () => {
          currentFolder = crumb.path
          $('filter').value = ''
          await loadFolder()
          $('folder-title').focus()
        }),
      )
    })
  }
  $('file-list').replaceChildren()
  if (!mount) {
    $('file-list').append(
      el(
        'p',
        'Use Mount folder to choose which files Nawa can access. Changes save directly to that folder.',
        'empty-state',
      ),
    )
    return
  }
  if (loadingFolder || folderError) {
    const message = el('p', folderError || 'Loading files…', 'muted')
    message.setAttribute('role', folderError ? 'alert' : 'status')
    $('file-list').append(message)
    if (folderError) $('file-list').append(button('Try again', loadFolder))
    return
  }
  const table = el('table', undefined, 'file-table')
  const head = el('thead')
  const hr = el('tr')
  const hasSource = (entry) =>
    entry.kind === 'file' &&
    status.editors?.includes(kinds[extension(entry.name)]) &&
    ['md', 'markdown', 'html', 'htm', 'csv', 'tsv', 'txt'].includes(extension(entry.name))
  const sourceColumn = visible.some(hasSource)
  const headings = ['Name', 'Modified', 'Size']
  if (sourceColumn) headings.push('Actions')
  for (const text of headings) {
    const cell = el('th', text)
    cell.scope = 'col'
    hr.append(cell)
  }
  head.append(hr)
  table.append(head)
  const body = el('tbody')
  for (const entry of visible) {
    const row = el('tr', undefined, 'file-entry')
    const nameCell = el('td')
    const name = el('button', undefined, 'file-name')
    name.type = 'button'
    name.title = entry.name
    name.setAttribute('aria-label', entry.name)
    const ext = extension(entry.name)
    const kind = entry.kind === 'directory' ? 'directory' : (kinds[ext] ?? '')
    name.append(
      el(
        'span',
        entry.kind === 'directory' ? '▰' : ext.slice(0, 4).toUpperCase() || 'FILE',
        `file-icon ${kind}`,
      ),
      el('bdi', entry.name),
    )
    nameCell.append(name)
    row.append(
      nameCell,
      el(
        'td',
        entry.modified
          ? new Date(entry.modified).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
          : 'Unavailable',
        'file-meta',
      ),
      el('td', entry.kind === 'directory' ? '—' : sizeLabel(entry.size), 'file-meta'),
    )
    const tools = el('td')
    if (hasSource(entry)) {
      const b = button('Source', (e) => {
        e.stopPropagation()
        return openFile(entry.path, true)
      })
      b.setAttribute('aria-label', 'Edit source of ' + entry.name)
      tools.append(b)
    }
    if (sourceColumn) row.append(tools)
    const run = action(async () => {
      if (entry.kind === 'blocked')
        throw new Error(
          'This is a link, junction, special file, or reserved filename and cannot be opened through this mount.',
        )
      if (entry.kind === 'directory') {
        currentFolder = entry.path
        $('filter').value = ''
        await loadFolder()
        $('folder-title').focus()
      } else await openFile(entry.path)
    })
    row.onclick = run
    body.append(row)
  }
  table.append(body)
  if (visible.length) $('file-list').append(table)
  if (!visible.length)
    $('file-list').append(
      el(
        'p',
        filter
          ? 'No matching files in this folder.'
          : mount.readOnly
            ? 'This folder is empty.'
            : 'This folder is empty. Use New to create a file or a subfolder.',
        'muted',
      ),
    )
}
function sizeLabel(bytes) {
  return bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1048576).toFixed(1)} MB`
}
function activate(id) {
  if (active !== id) notify()
  active = id
  $('files-view').hidden = !!id
  for (const tab of tabs) tab.view.hidden = tab.id !== id
  renderTabs()
  updateToolbar()
  const tab = tabs.find((t) => t.id === id)
  tab?.item.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}
function renderTabs() {
  for (const tab of tabs) {
    if (!tab.item) {
      const item = el('div', undefined, 'tab')
      const label = button('', () => activate(tab.id))
      label.className = 'tab-label'
      label.setAttribute('aria-controls', tab.view.id)
      const close = button('×', () => closeTab(tab))
      close.className = 'icon-button'
      item.append(label, close)
      tab.item = item
      $('tabs').append(item)
    }
    const [label, close] = tab.item.children
    const filename = base(tab.path)
    tab.item.classList.toggle('active', tab.id === active)
    tab.item.classList.toggle('dirty', tab.dirty)
    label.textContent = filename + (tab.source && status.mode !== 'source-only' ? ' · Source' : '')
    label.title = [mounts.find((m) => m.id === tab.mount)?.name, tab.path]
      .filter(Boolean)
      .join(' / ')
    label.setAttribute('aria-pressed', String(tab.id === active))
    label.setAttribute('aria-label', label.textContent + (tab.dirty ? ', unsaved changes' : ''))
    close.title = 'Close ' + filename
    close.setAttribute('aria-label', close.title)
  }
}
$('tabs').addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const index = tabs.findIndex((tab) => tab.item.contains(event.target))
  if (index < 0) return
  const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[
    event.key
  ]
  if (next === undefined) return
  event.preventDefault()
  tabs[(next + tabs.length) % tabs.length].item.firstElementChild.focus()
})
function updateToolbar() {
  const tab = tabs.find((t) => t.id === active)
  const mount = mounts.find((m) => m.id === currentMount)
  const tabMount = tab && mounts.find((m) => m.id === tab.mount)
  document.querySelector('.toolbar').hidden = !tabs.length
  $('home').setAttribute('aria-pressed', String(!tab))
  $('file-actions').hidden = !tab
  $('new-file').hidden = !mount
  $('new-file').disabled = !mount || !!mount.readOnly || loadingFolder || !!folderError
  $('new-file').title = mount?.readOnly
    ? 'This folder is read-only'
    : 'Create in ' + (currentFolder || mount?.name || 'this folder')
  for (const id of ['save', 'save-as']) $(id).disabled = !tab || !!tabMount?.readOnly
  const location = tab
    ? tab.path
    : mount
      ? [mount.root, currentFolder].filter(Boolean).join(' / ')
      : ''
  const count =
    (visibleCount === entries.length ? '' : visibleCount + ' of ') +
    entries.length +
    (entries.length === 1 ? ' item' : ' items')
  const state = tab
    ? tabMount?.readOnly
      ? 'Read-only'
      : tab.dirty
        ? 'Unsaved changes'
        : 'Saved'
    : !mount || loadingFolder || folderError
      ? ''
      : mount.readOnly
        ? 'Read-only · ' + count
        : count
  $('folder-title').title = mount ? [mount.root, currentFolder].filter(Boolean).join(' / ') : ''
  $('status-left').parentElement.hidden = !mount && !tab
  $('status-left').textContent = tab ? [state, location].join(' · ') : state
  $('status-left').title = location
  const text = tab?.text
  $('status-right').textContent = text
    ? [
        text.bom ? 'UTF-8 with BOM' : 'UTF-8',
        text.eol === 'crlf'
          ? 'CRLF'
          : text.eol === 'mixed'
            ? 'Mixed line endings → LF when saved'
            : 'LF',
      ].join(' · ')
    : ''
  document.title = (tab ? (tab.dirty ? '● ' : '') + base(tab.path) : 'Files') + ' · Nawa'
}
function updateDirty(tab, dirty) {
  tab.dirty = dirty
  renderTabs()
  updateToolbar()
}
const opening = new Map()
async function openFile(relative, forceSource = false, mount = currentMount) {
  const key = JSON.stringify([mount, relative, forceSource])
  if (opening.has(key)) return opening.get(key)
  const pending = openFileOnce(relative, forceSource, mount)
  opening.set(key, pending)
  try {
    await pending
  } finally {
    opening.delete(key)
  }
}
async function openFileOnce(relative, forceSource, mount) {
  notify()
  if (!mount) throw new Error('Mount a folder before opening a file.')
  const existing = tabs.find(
    (t) =>
      t.mount === mount &&
      t.path === relative &&
      t.source === (forceSource || !status.editors?.includes(kinds[extension(relative)])),
  )
  if (existing) {
    activate(existing.id)
    ;(existing.textarea ?? existing.item.firstElementChild).focus()
    return
  }
  const kind = kinds[extension(relative)]
  const native = !forceSource && status.editors?.includes(kind)
  let info, text
  if (native) info = await api('/api/tabs', { method: 'POST', data: { mount, path: relative } })
  else text = await api('/api/text' + query(mount, relative))
  const tab = {
    id: info?.id ?? crypto.randomUUID(),
    mount,
    path: relative,
    source: !native,
    dirty: false,
    view: el('div', undefined, 'editor-view'),
    text,
  }
  if (native) {
    const frame = document.createElement('iframe')
    frame.title = `Nawa ${kind}: ${base(relative)}`
    frame.src = info.url
    // The original HTML editor has its own opaque sandbox for authored HTML.
    frame.allow = 'clipboard-read; clipboard-write'
    tab.frame = frame
    tab.view.append(frame)
    frame.addEventListener('load', () => {
      if (tab.frame.contentDocument?.title?.includes('Error'))
        notify('The editor did not load. Rebuild the browser assets.', true)
    })
  } else {
    const textarea = el('textarea', undefined, 'source-editor')
    textarea.readOnly = !!mounts.find((m) => m.id === mount)?.readOnly
    textarea.spellcheck = false
    textarea.wrap = 'off'
    textarea.value = text.text
    textarea.setAttribute('aria-label', `Edit ${base(relative)}`)
    tab.initialValue = textarea.value
    tab.textarea = textarea
    textarea.oninput = () => {
      const dirty = textarea.value !== tab.initialValue
      if (dirty !== tab.dirty) updateDirty(tab, dirty)
    }
    // Escape then Tab, or Shift+Tab, lets a keyboard user leave the editor.
    let releaseTab = false
    textarea.setAttribute(
      'aria-description',
      'Press Escape then Tab to move focus out of the editor.',
    )
    textarea.onkeydown = (event) => {
      if (event.isComposing) return
      if (event.key === 'Tab' && !event.shiftKey && !releaseTab && !textarea.readOnly) {
        event.preventDefault()
        textarea.setRangeText('  ', textarea.selectionStart, textarea.selectionEnd, 'end')
        textarea.dispatchEvent(new Event('input'))
      }
      releaseTab = event.key === 'Escape'
    }
    tab.view.append(textarea)
  }
  tab.view.id = 'view-' + tab.id
  tabs.push(tab)
  $('views').append(tab.view)
  activate(tab.id)
  if (tab.source) tab.textarea.focus()
  else tab.item.firstElementChild.focus()
}
async function closeTab(tab, discard = false) {
  if (
    !discard &&
    isDirty(tab) &&
    !confirm(`Close “${base(tab.path)}” and discard unsaved changes?`)
  )
    return false
  if (!tab.source) await api(`/api/tabs/${tab.id}`, { method: 'DELETE' })
  const index = tabs.indexOf(tab)
  if (index < 0) return true
  const focused =
    tab.item.contains(document.activeElement) || tab.view.contains(document.activeElement)
  tab.item.remove()
  tab.view.remove()
  editorSubscribers.delete(tab.id)
  editorEvents.delete(tab.id)
  tabs = tabs.filter((t) => t !== tab)
  activate(active === tab.id ? (tabs[index]?.id ?? tabs[index - 1]?.id ?? null) : active)
  if (focused) {
    const next = tabs.find((item) => item.id === active)
    ;(next?.item.firstElementChild ?? $('folder-title')).focus()
  }
  return true
}
function isDirty(tab) {
  return tab.source ? tab.dirty : (tab.frame?.contentWindow?.nawaBridge?.isDirty?.() ?? tab.dirty)
}
async function saveTab(as = false) {
  const tab = tabs.find((t) => t.id === active)
  if (!tab || mounts.find((m) => m.id === tab.mount)?.readOnly) return
  if (!tab.source) {
    await api(`/api/tabs/${tab.id}/command`, {
      method: 'POST',
      data: { command: as ? 'saveAs' : 'save' },
    })
    return
  }
  let target = tab.path
  if (as) {
    const picked = await pickFile(tab, {
      kind: 'save',
      title: 'Save As',
      defaultName: base(tab.path),
    })
    if (!picked) return
    target = picked.path
  }
  const savedValue = tab.textarea.value
  let value = savedValue
  if (tab.text.eol === 'crlf') value = value.replace(/\r?\n/g, '\r\n')
  if (tab.text.bom) value = '\ufeff' + value
  const result = await api('/api/file' + query(tab.mount, target), {
    method: 'PUT',
    raw: new TextEncoder().encode(value),
    headers: as ? { 'If-None-Match': '*' } : { 'If-Match': `"${tab.text.revision}"` },
  })
  tab.path = target
  tab.textarea.setAttribute('aria-label', 'Edit ' + base(target))
  tab.text.revision = result.revision
  if (tab.text.eol === 'mixed') tab.text.eol = 'lf'
  tab.initialValue = savedValue
  updateDirty(tab, tab.textarea.value !== savedValue)
  notify(`Saved ${target}`)
  await loadFolder()
}
async function reloadTab() {
  const tab = tabs.find((t) => t.id === active)
  if (!tab) return
  if (isDirty(tab) && !confirm('Reload from disk and discard your unsaved changes?')) return
  const { mount, path, source } = tab
  await closeTab(tab, true)
  await openFile(path, source, mount)
}
async function downloadTab() {
  const tab = tabs.find((t) => t.id === active)
  if (!tab) return
  const a = document.createElement('a')
  a.href = '/api/file' + query(tab.mount, tab.path)
  a.download = base(tab.path)
  a.click()
  notify('Downloaded the last saved version. Unsaved changes are not included.')
}
async function newFile() {
  if (!currentMount) return mountFolder()
  const result = await modal('Create in this folder', ({ body, submit }) => {
    const select = el('select')
    const types = [
      ['directory', 'Folder'],
      ['txt', 'Text file'],
      ['md', 'Markdown document'],
      ['html', 'HTML document'],
      ['csv', 'CSV file'],
      ['json', 'JSON file'],
    ]
    types.splice(
      1,
      0,
      ...[
        ['docx', 'Word document'],
        ['xlsx', 'Excel workbook'],
        ['pptx', 'PowerPoint presentation'],
        ['pdf', 'PDF document'],
      ].filter(([ext]) => status.editors?.includes(kinds[ext])),
    )
    for (const [value, title] of types) {
      const option = el('option', title)
      option.value = value
      select.append(option)
    }
    select.value = status.mode === 'source-only' ? 'txt' : 'docx'
    field(body, 'File type', select)
    const name = field(body, 'Name', el('input'))
    name.value = `Untitled.${select.value}`
    select.onchange = () => {
      name.value = select.value === 'directory' ? 'New folder' : `Untitled.${select.value}`
    }
    body.append(
      el(
        'p',
        `Location: ${mounts.find((m) => m.id === currentMount)?.name} / ${currentFolder || '(root)'}`,
        'form-help',
      ),
    )
    submit('Cancel', (done) => done(null), false)
    submit('Create', async (done) => {
      if (!name.value || /[/\\]/.test(name.value))
        throw new Error('Enter a filename, without directory separators.')
      if (select.value !== 'directory' && !name.value.toLowerCase().endsWith(`.${select.value}`))
        throw new Error(`The filename must end with .${select.value}.`)
      const relative = currentFolder ? `${currentFolder}/${name.value}` : name.value
      await api('/api/files', {
        method: 'POST',
        data: {
          mount: currentMount,
          path: relative,
          kind: select.value === 'directory' ? 'directory' : 'file',
        },
      })
      done({ path: relative, directory: select.value === 'directory' })
    })
  })
  if (result) {
    await loadFolder()
    if (!result.directory) await openFile(result.path)
  }
}
async function pickFile(tab, request) {
  return modal(
    request.title || (request.kind === 'save' ? 'Save As' : 'Choose a file'),
    ({ body, done, submit }) => {
      let folder = parentPath(tab.path),
        selected = null
      const bar = el('div', undefined, 'picker-path')
      const where = el('span')
      const up = button('↑ Up', async () => {
        folder = parentPath(folder)
        await show()
      })
      bar.append(up, where)
      const list = el('div', undefined, 'picker-list')
      body.append(bar, list)
      const input =
        request.kind === 'save'
          ? field(body, 'Filename (a new file; existing files are not overwritten)', el('input'))
          : null
      if (input) input.value = request.defaultName || base(tab.path)
      const folderOnly =
        request.directoryOnly === true || request.properties?.includes('openDirectory')
      async function show() {
        selected = null
        where.textContent = `${mounts.find((m) => m.id === tab.mount)?.name ?? 'Folder'} / ${folder || '(root)'}`
        up.disabled = !folder
        const files = await api('/api/tree' + query(tab.mount, folder))
        list.replaceChildren()
        for (const file of files.filter(
          (f) => f.kind !== 'blocked' && (!folderOnly || f.kind === 'directory'),
        )) {
          const row = el('button', file.name, 'picker-entry')
          row.type = 'button'
          row.dataset.kind = file.kind
          row.onclick = action(async () => {
            if (file.kind === 'directory') {
              folder = file.path
              await show()
            } else {
              selected = file.path
              for (const child of list.children) child.removeAttribute('aria-pressed')
              row.setAttribute('aria-pressed', 'true')
              if (input) input.value = file.name
            }
          })
          row.ondblclick = () => {
            if (file.kind === 'file' && !input) done({ path: file.path })
          }
          list.append(row)
        }
      }
      submit('Cancel', (finish) => finish(null), false)
      submit(request.kind === 'save' ? 'Save' : folderOnly ? 'Choose folder' : 'Open', (finish) => {
        if (input) {
          if (!input.value || /[/\\]/.test(input.value))
            throw new Error('Enter a filename, without directory separators.')
          finish({ path: folder ? `${folder}/${input.value}` : input.value })
        } else if (folderOnly) finish({ path: folder })
        else {
          if (!selected) throw new Error('Select a file.')
          finish({ path: selected })
        }
      })
      show().catch((error) => {
        $('modal-error').textContent = error.message
      })
    },
  )
}
window.nawaWorkspace = {
  async openLinkedNote(tabId, result) {
    const source = tabs.find((tab) => tab.id === tabId)
    if (!source || source.mount !== result.mount)
      throw new Error('The source note is no longer open.')
    await openFile(result.path, false, source.mount)
    const target = tabs.find((tab) => tab.mount === source.mount && tab.path === result.path)
    target?.frame?.contentWindow?.focus()
  },
  subscribe(tabId, callback) {
    editorSubscribers.set(tabId, callback)
    for (const packet of editorEvents.get(tabId) ?? []) callback(packet)
    editorEvents.delete(tabId)
    return () => editorSubscribers.delete(tabId)
  },
  dialog(tabId, request) {
    const run = () => this.showDialog(tabId, request)
    const result = dialogQueue.then(run, run)
    dialogQueue = result.catch(() => {})
    return result
  },
  async showDialog(tabId, request) {
    const tab = tabs.find((t) => t.id === tabId)
    if (!tab) return null
    if (request.kind !== 'message') return pickFile(tab, request)
    return modal(request.title || 'Nawa', ({ body, submit }) => {
      body.append(el('p', request.message), el('p', request.detail || ''))
      ;(request.buttons || ['OK']).forEach((label, index) =>
        submit(
          label.replace(/&/g, ''),
          (done) => done({ response: index }),
          index === (request.defaultId ?? 0),
        ),
      )
    })
  },
  notify,
}
window.addEventListener('message', (event) => {
  if (event.origin !== location.origin || event.data?.source !== 'nawa-browser') return
  const tab = tabs.find((t) => t.frame?.contentWindow === event.source && t.id === event.data.tabId)
  if (!tab) return
  if (event.data.type === 'dirty') updateDirty(tab, event.data.dirty === true)
  if (event.data.type === 'opened' && event.data.path) {
    tab.path = event.data.path
    renderTabs()
    updateToolbar()
  }
  if (event.data.type === 'copied') {
    notify(`Saved copy ${event.data.path}. The original remains open with its pending edits.`)
    void loadFolder().catch((error) => notify(error.message, true))
  }
  if (event.data.type === 'saved') {
    if (event.data.path) tab.path = event.data.path
    updateDirty(tab, false)
    notify(`Saved ${tab.path}`)
    void loadFolder().catch((error) => notify(error.message, true))
  }
  if (event.data.type === 'error') notify(event.data.message, true)
})
window.addEventListener('beforeunload', (event) => {
  if (tabs.some(isDirty)) {
    event.preventDefault()
    event.returnValue = ''
  }
})
window.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    if ($('modal').open || !active) return
    event.preventDefault()
    action(() => saveTab(event.shiftKey))()
  }
})
$('reconnect').onclick = action(connect)
document.querySelector('.notice-bar button').onclick = () => notify()
$('mount-top').onclick = action(mountFolder)
$('refresh').onclick = action(refreshMounts)
$('home').onclick = () => {
  activate(null)
  action(loadFolder)()
  $('folder-title').focus()
}
$('new-file').onclick = action(newFile)
$('save').onclick = action(() => saveTab())
$('save-as').onclick = action(() => saveTab(true))
$('reload').onclick = action(reloadTab)
$('download').onclick = action(downloadTab)
$('filter').oninput = renderFiles
$('filter').onkeydown = (event) => {
  if (event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    $('filter').value = ''
    renderFiles()
  }
}
updateToolbar()
action(connect)()
