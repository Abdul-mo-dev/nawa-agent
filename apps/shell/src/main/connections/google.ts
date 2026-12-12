import { randomUUID } from 'node:crypto'
import { ConnectionError } from './errors'
import type { ConnectionOperation, ConnectionTransport } from './types'
import {
  PROVIDER_LIMITS,
  array,
  binary,
  binaryResult,
  checkArgs,
  checkSignal,
  contentArg,
  decodeBase64,
  enumArg,
  filenameArg,
  htmlText,
  idArg,
  invalid,
  json,
  jsonBody,
  limitArg,
  mimeType,
  object,
  outgoingMail,
  pageToken,
  queryPath,
  readPageToken,
  remoteText,
  safeFilename,
  safeWebUrl,
  segment,
  stringArg,
  text,
  transportContext,
  untrusted,
  unsupported,
  type JsonObject,
  type OutgoingMail,
} from './provider-utils'

const MAIL_HEADERS = [
  'From',
  'To',
  'Cc',
  'Bcc',
  'Reply-To',
  'Subject',
  'Date',
  'Message-ID',
  'In-Reply-To',
  'References',
]
function decodeText(bytes: Uint8Array, charset = 'utf-8'): string {
  try {
    return new TextDecoder(charset).decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}
function decodeHeader(value: unknown): string {
  return remoteText(
    text(value).replace(
      /=\?([^?]+)\?([bq])\?([^?]*)\?=/gi,
      (whole, charset: string, encoding: string, data: string) => {
        try {
          const bytes =
            encoding.toLowerCase() === 'b'
              ? decodeBase64(data, false, 8192)
              : Buffer.from(
                  data
                    .replace(/_/g, ' ')
                    .replace(/=([a-f\d]{2})/gi, (_: string, hex: string) =>
                      String.fromCharCode(parseInt(hex, 16)),
                    ),
                  'latin1',
                )
          return decodeText(bytes, charset)
        } catch {
          return whole
        }
      },
    ),
    2000,
  )
}
function header(part: JsonObject, name: string): string {
  const item = array(part.headers)
    .map(object)
    .find((value) => text(value.name).toLowerCase() === name.toLowerCase())
  return decodeHeader(item?.value)
}
function messageSummary(message: JsonObject) {
  const payload = object(message.payload)
  const headers = MAIL_HEADERS.flatMap((name) => {
    const value = header(payload, name)
    return value ? [{ name, value }] : []
  })
  return {
    id: remoteText(message.id, 2048),
    threadId: remoteText(message.threadId, 2048),
    subject: header(payload, 'Subject'),
    from: header(payload, 'From'),
    to: header(payload, 'To'),
    cc: header(payload, 'Cc'),
    date: header(payload, 'Date'),
    snippet: htmlText(message.snippet, 500),
    headers,
    labelIds: array(message.labelIds)
      .slice(0, 50)
      .map((value) => remoteText(value, 100)),
  }
}
function parts(payload: JsonObject): JsonObject[] {
  const result: JsonObject[] = []
  const pending = [{ part: payload, depth: 0 }]
  while (pending.length && result.length < 256) {
    const next = pending.pop()!
    result.push(next.part)
    if (next.depth < 20)
      for (const part of array(next.part.parts).slice(0, 256).reverse())
        pending.push({ part: object(part), depth: next.depth + 1 })
  }
  return result
}
function attachments(payload: JsonObject) {
  return parts(payload)
    .filter(
      (part) => text(part.filename) || /^attachment\b/i.test(header(part, 'Content-Disposition')),
    )
    .map((part) => {
      const body = object(part.body)
      return {
        id:
          text(body.attachmentId) ||
          (typeof body.data === 'string' ? `inline:${text(part.partId)}` : ''),
        name: safeFilename(decodeHeader(part.filename), 'attachment'),
        mimeType: mimeType(part.mimeType),
        size: typeof body.size === 'number' && body.size >= 0 ? body.size : undefined,
        inline: /^inline\b/i.test(header(part, 'Content-Disposition')),
        part,
      }
    })
    .filter((item) => item.id)
}
async function gmailMessage(
  transport: ConnectionTransport,
  id: string,
  full: boolean,
  signal: AbortSignal,
) {
  const query = new URLSearchParams({ format: full ? 'full' : 'metadata' })
  if (!full) MAIL_HEADERS.forEach((name) => query.append('metadataHeaders', name))
  return json(transport, queryPath(`/users/me/messages/${segment(id)}`, query), signal)
}
async function gmailBody(
  message: JsonObject,
  messageId: string,
  transport: ConnectionTransport,
  signal: AbortSignal,
) {
  const bodyParts = parts(object(message.payload)).filter(
    (part) =>
      !text(part.filename) &&
      !/^attachment\b/i.test(header(part, 'Content-Disposition')) &&
      (text(part.mimeType).toLowerCase() === 'text/plain' ||
        text(part.mimeType).toLowerCase() === 'text/html'),
  )
  const plain = bodyParts.filter((part) => text(part.mimeType).toLowerCase() === 'text/plain')
  const chosen = (plain.length ? plain : bodyParts).slice(0, 20)
  let content = '',
    requests = 0,
    truncated = chosen.length < (plain.length || bodyParts.length)
  for (const part of chosen) {
    checkSignal(signal)
    const body = object(part.body)
    let data = body.data
    if (typeof data !== 'string' && text(body.attachmentId)) {
      if (requests++ >= 5) {
        truncated = true
        continue
      }
      data = (
        await json(
          transport,
          `/users/me/messages/${segment(messageId)}/attachments/${segment(text(body.attachmentId))}`,
          signal,
        )
      ).data
    }
    if (typeof data !== 'string') continue
    const charset =
      /charset\s*=\s*["']?([^;\s"']+)/i.exec(header(part, 'Content-Type'))?.[1] ?? 'utf-8'
    const decoded = decodeText(decodeBase64(data, true), charset)
    const rendered = plain.length ? decoded : htmlText(decoded, PROVIDER_LIMITS.remoteText + 1)
    if (!plain.length && decoded.length > (PROVIDER_LIMITS.remoteText + 1) * 6) truncated = true
    content += `${content ? '\n' : ''}${rendered}`
    if (content.length > PROVIDER_LIMITS.remoteText) {
      truncated = true
      break
    }
  }
  return { body: remoteText(content), bodyTruncated: truncated }
}
function encodedHeader(value: string): string {
  const words: string[] = []
  let chunk = ''
  for (const character of value) {
    if (Buffer.byteLength(chunk + character, 'utf8') > 42) {
      words.push(`=?UTF-8?B?${Buffer.from(chunk).toString('base64')}?=`)
      chunk = ''
    }
    chunk += character
  }
  if (chunk) words.push(`=?UTF-8?B?${Buffer.from(chunk).toString('base64')}?=`)
  return words.join('\r\n ')
}
const foldedBase64 = (bytes: Uint8Array) =>
  Buffer.from(bytes)
    .toString('base64')
    .match(/.{1,76}/g)
    ?.join('\r\n') ?? ''
function mimeMail(mail: OutgoingMail, from: string): string {
  const headers = [
    `From: ${from}`,
    `To: ${mail.to.join(',\r\n ')}`,
    ...(mail.cc.length ? [`Cc: ${mail.cc.join(',\r\n ')}`] : []),
    ...(mail.bcc.length ? [`Bcc: ${mail.bcc.join(',\r\n ')}`] : []),
    `Subject: ${encodedHeader(mail.subject)}`,
    'MIME-Version: 1.0',
  ]
  const body = [
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    foldedBase64(Buffer.from(mail.body.replace(/\r?\n/g, '\r\n'), 'utf8')),
  ].join('\r\n')
  if (!mail.attachments.length) return [...headers, body].join('\r\n')
  const boundary = `nawa_mail_${randomUUID()}`
  const entries = mail.attachments.map((attachment) => {
    const fallback = attachment.name.replace(/[^a-z\d._-]/gi, '_').slice(0, 100) || 'attachment'
    return [
      `Content-Type: ${attachment.mimeType}`,
      `Content-Disposition: attachment; filename="${fallback}";`,
      ` filename*=UTF-8''${segment(attachment.name)}`,
      'Content-Transfer-Encoding: base64',
      '',
      foldedBase64(attachment.bytes),
    ].join('\r\n')
  })
  return [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    body,
    ...entries.flatMap((entry) => [`--${boundary}`, entry]),
    `--${boundary}--`,
    '',
  ].join('\r\n')
}

export async function executeGmail(
  operation: ConnectionOperation,
  args: JsonObject,
  transport: ConnectionTransport,
  signal: AbortSignal,
): Promise<unknown> {
  if (operation === 'mail.search') {
    checkArgs(args, ['query', 'limit', 'pageToken'])
    const query = stringArg(args, 'query', { optional: true, empty: true, max: 2048 }) ?? ''
    const limit = limitArg(args)
    const context = `gmail:search:${transportContext(transport)}:${query}:${limit}`
    const cursor = readPageToken(args, context)
    const result = await json(
      transport,
      queryPath('/users/me/messages', {
        maxResults: String(limit),
        ...(query ? { q: query } : {}),
        ...(cursor ? { pageToken: cursor.cursor } : {}),
      }),
      signal,
    )
    const items = array(result.messages).slice(0, limit).map(object)
    const messages: ReturnType<typeof messageSummary>[] = []
    // Bound fan-out: Gmail list returns only IDs, so hydrate five at a time.
    for (let i = 0; i < items.length; i += 5) {
      const page = await Promise.all(
        items.slice(i, i + 5).map(async (item) => {
          const id = idArg(item, 'id')!
          return messageSummary(await gmailMessage(transport, id, false, signal))
        }),
      )
      messages.push(...page)
    }
    return untrusted({
      service: 'gmail',
      messages,
      nextPageToken: text(result.nextPageToken)
        ? pageToken(context, text(result.nextPageToken))
        : undefined,
      resultSizeEstimate:
        typeof result.resultSizeEstimate === 'number' ? result.resultSizeEstimate : undefined,
    })
  }
  if (operation === 'mail.read') {
    checkArgs(args, ['messageId'])
    const id = idArg(args, 'messageId')!
    const message = await gmailMessage(transport, id, true, signal)
    return untrusted({
      service: 'gmail',
      message: {
        ...messageSummary(message),
        ...(await gmailBody(message, id, transport, signal)),
        attachments: attachments(object(message.payload)).map(
          ({ part: _part, ...attachment }) => attachment,
        ),
      },
    })
  }
  if (operation === 'mail.attachment') {
    checkArgs(args, ['messageId', 'attachmentId'])
    const messageId = idArg(args, 'messageId')!,
      attachmentId = idArg(args, 'attachmentId')!
    const message = await gmailMessage(transport, messageId, true, signal)
    const attachment = attachments(object(message.payload)).find((item) => item.id === attachmentId)
    if (!attachment)
      invalid(
        'This attachment was not found on the selected message. Read the message again for current attachment IDs.',
      )
    if (attachment.size !== undefined && attachment.size > PROVIDER_LIMITS.downloadBytes)
      throw new ConnectionError(
        'too-large',
        'The attachment exceeds 25 MiB. Download a smaller attachment.',
      )
    const data = attachmentId.startsWith('inline:')
      ? object(attachment.part.body).data
      : (
          await json(
            transport,
            `/users/me/messages/${segment(messageId)}/attachments/${segment(attachmentId)}`,
            signal,
          )
        ).data
    return binaryResult(attachment.name, attachment.mimeType, decodeBase64(data, true))
  }
  if (operation === 'mail.draft' || operation === 'mail.send') {
    const mail = outgoingMail(args)
    const profile = await json(transport, '/users/me/profile', signal)
    const from = text(profile.emailAddress)
    if (
      !/^[a-z\d.!#$%&'*+/=?^_`{|}~-]+@[a-z\d](?:[a-z\d.-]*[a-z\d])?$/i.test(from) ||
      from.length > 254
    )
      throw new ConnectionError(
        'request-failed',
        'Gmail did not return a valid sender address for the connected account.',
      )
    const raw = Buffer.from(mimeMail(mail, from), 'utf8').toString('base64url')
    const draft = operation === 'mail.draft'
    const result = await json(
      transport,
      draft ? '/users/me/drafts' : '/users/me/messages/send',
      signal,
      jsonBody(draft ? { message: { raw } } : { raw }),
    )
    return untrusted({
      service: 'gmail',
      status: draft ? 'draft-created' : 'sent',
      id: remoteText(result.id, 2048),
      messageId: remoteText(draft ? object(result.message).id : result.id, 2048),
      threadId: remoteText(draft ? object(result.message).threadId : result.threadId, 2048),
    })
  }
  unsupported('This operation is not supported by Gmail.')
}

const DRIVE_FIELDS =
  'id,name,mimeType,size,modifiedTime,webViewLink,parents,description,capabilities(canDownload,canEdit),shortcutDetails(targetId,targetMimeType)'
function driveFile(file: JsonObject) {
  const capabilities = object(file.capabilities)
  const shortcut = object(file.shortcutDetails)
  return {
    id: remoteText(file.id, 2048),
    name: remoteText(file.name, 255),
    mimeType: mimeType(file.mimeType),
    size: /^\d+$/.test(text(file.size))
      ? text(file.size)
      : typeof file.size === 'number'
        ? file.size
        : undefined,
    modifiedTime: remoteText(file.modifiedTime, 100),
    webUrl: safeWebUrl(file.webViewLink),
    description: remoteText(file.description, 2000),
    folder: file.mimeType === 'application/vnd.google-apps.folder',
    parentIds: array(file.parents)
      .slice(0, 5)
      .map((id) => remoteText(id, 2048)),
    canDownload:
      typeof capabilities.canDownload === 'boolean' ? capabilities.canDownload : undefined,
    canEdit: typeof capabilities.canEdit === 'boolean' ? capabilities.canEdit : undefined,
    ...(shortcut.targetId
      ? {
          shortcut: {
            fileId: remoteText(shortcut.targetId, 2048),
            mimeType: mimeType(shortcut.targetMimeType),
          },
        }
      : {}),
  }
}
const EXPORTS = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  csv: 'text/csv',
  pdf: 'application/pdf',
} as const
type ExportFormat = keyof typeof EXPORTS
const NATIVE_FORMATS: Record<
  string,
  { default: ExportFormat; text: ExportFormat; allowed: ExportFormat[] }
> = {
  'application/vnd.google-apps.document': {
    default: 'docx',
    text: 'txt',
    allowed: ['docx', 'txt', 'pdf'],
  },
  'application/vnd.google-apps.spreadsheet': {
    default: 'xlsx',
    text: 'xlsx',
    allowed: ['xlsx', 'csv', 'pdf'],
  },
  'application/vnd.google-apps.presentation': {
    default: 'pptx',
    text: 'txt',
    allowed: ['pptx', 'txt', 'pdf'],
  },
  'application/vnd.google-apps.drawing': { default: 'pdf', text: 'pdf', allowed: ['pdf'] },
}
function nativeExport(type: string, mode: string, requested?: ExportFormat) {
  const formats = NATIVE_FORMATS[type]
  if (!formats)
    unsupported(
      'This Google-native file cannot be exported here. Export it in Google Drive, then upload a regular file.',
    )
  const format = requested ?? (mode === 'text' ? formats.text : formats.default)
  if (!formats.allowed.includes(format))
    invalid('The chosen export format is not supported for this Google-native file type.')
  return { format, mimeType: EXPORTS[format] }
}
const driveLiteral = (value: string) => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
export async function executeGoogleDrive(
  operation: ConnectionOperation,
  args: JsonObject,
  transport: ConnectionTransport,
  signal: AbortSignal,
): Promise<unknown> {
  if (operation === 'drive.search') {
    checkArgs(args, ['query', 'folderId', 'limit', 'pageToken'])
    const query = stringArg(args, 'query', { optional: true, empty: true, max: 2048 }) ?? ''
    const folderId = idArg(args, 'folderId', true)
    const limit = limitArg(args)
    const context = `google-drive:search:${transportContext(transport)}:${JSON.stringify([query, folderId, limit])}`
    const cursor = readPageToken(args, context)
    const clauses = ['trashed = false']
    if (query) clauses.push(`fullText contains '${driveLiteral(query)}'`)
    if (folderId || !query) clauses.push(`'${driveLiteral(folderId ?? 'root')}' in parents`)
    const result = await json(
      transport,
      queryPath('/files', {
        q: clauses.join(' and '),
        pageSize: String(limit),
        fields: `nextPageToken,files(${DRIVE_FIELDS})`,
        orderBy: 'folder,name',
        ...(cursor ? { pageToken: cursor.cursor } : {}),
      }),
      signal,
    )
    return untrusted({
      service: 'google-drive',
      files: array(result.files)
        .slice(0, limit)
        .map((value) => driveFile(object(value))),
      nextPageToken: text(result.nextPageToken)
        ? pageToken(context, text(result.nextPageToken))
        : undefined,
    })
  }
  if (operation === 'drive.read') {
    checkArgs(args, ['fileId', 'mode', 'exportFormat'])
    const fileId = idArg(args, 'fileId')!
    const mode = enumArg(args, 'mode', ['metadata', 'text', 'download'] as const, 'metadata')!
    const requested = enumArg(args, 'exportFormat', Object.keys(EXPORTS) as ExportFormat[])
    if (mode === 'metadata' && requested)
      invalid('Choose text or download mode to export file content.')
    const path = `/files/${segment(fileId)}`
    const file = await json(transport, queryPath(path, { fields: DRIVE_FIELDS }), signal)
    if (mode === 'metadata') return untrusted({ service: 'google-drive', file: driveFile(file) })
    if (file.mimeType === 'application/vnd.google-apps.folder')
      invalid('This item is a folder. List it with drive.search and its folderId.')
    if (file.mimeType === 'application/vnd.google-apps.shortcut')
      invalid(
        'This item is a shortcut. Read its metadata and use the target fileId to download the target.',
      )
    if (object(file.capabilities).canDownload === false)
      throw new ConnectionError(
        'permission-denied',
        'Google Drive does not permit downloading this file.',
      )
    if (text(file.mimeType).startsWith('application/vnd.google-apps.')) {
      const output = nativeExport(text(file.mimeType), mode, requested)
      const bytes = await binary(
        transport,
        queryPath(`${path}/export`, { mimeType: output.mimeType }),
        signal,
      )
      const name = safeFilename(file.name)
      return binaryResult(
        name.toLowerCase().endsWith(`.${output.format}`) ? name : `${name}.${output.format}`,
        output.mimeType,
        bytes,
        file.webViewLink,
      )
    }
    if (requested)
      invalid(
        'Export formats apply only to Google-native documents, spreadsheets, presentations and drawings.',
      )
    if (Number(file.size) > PROVIDER_LIMITS.downloadBytes)
      throw new ConnectionError(
        'too-large',
        'The download exceeds 25 MiB. Download a smaller file.',
      )
    return binaryResult(
      file.name,
      file.mimeType,
      await binary(transport, queryPath(path, { alt: 'media' }), signal),
      file.webViewLink,
    )
  }
  if (operation === 'drive.upload') {
    checkArgs(args, ['name', 'content', 'encoding', 'mimeType', 'folderId', 'fileId'])
    const name = filenameArg(args),
      content = contentArg(args, PROVIDER_LIMITS.uploadBytes)
    const folderId = idArg(args, 'folderId', true),
      fileId = idArg(args, 'fileId', true)
    if (fileId && folderId)
      invalid('Updating a file uses fileId only. folderId is for creating a new file.')
    if (content.mimeType.startsWith('application/vnd.google-apps.'))
      unsupported(
        'Upload a regular file MIME type. Google-native conversion is not supported by this operation.',
      )
    if (fileId) {
      const existing = await json(
        transport,
        queryPath(`/files/${segment(fileId)}`, { fields: 'id,name,mimeType' }),
        signal,
      )
      if (text(existing.mimeType).startsWith('application/vnd.google-apps.'))
        unsupported(
          'This operation updates regular files. Export the Google-native document and upload a separate file.',
        )
      if (existing.name !== name)
        invalid(
          'To update file contents, supply the current file name. This operation does not rename files.',
        )
    }
    const boundary = `nawa_drive_${randomUUID()}`
    const metadata = {
      ...(fileId ? {} : { name, ...(folderId ? { parents: [folderId] } : {}) }),
      mimeType: content.mimeType,
    }
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${content.mimeType}\r\n\r\n`,
      ),
      Buffer.from(content.bytes),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    const response = await json(
      transport,
      queryPath(`/upload/drive/v3/files${fileId ? `/${segment(fileId)}` : ''}`, {
        uploadType: 'multipart',
        fields: DRIVE_FIELDS,
      }),
      signal,
      {
        method: fileId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      },
    )
    return untrusted({
      service: 'google-drive',
      status: fileId ? 'updated' : 'created',
      file: driveFile(response),
    })
  }
  unsupported('This operation is not supported by Google Drive.')
}
