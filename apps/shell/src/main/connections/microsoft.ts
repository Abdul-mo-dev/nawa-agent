import { ConnectionError } from './errors'
import type { ConnectionOperation, ConnectionTransport } from './types'
import {
  PROVIDER_LIMITS,
  array,
  binary,
  binaryResult,
  checkArgs,
  contentArg,
  enumArg,
  filenameArg,
  graphPage,
  htmlText,
  idArg,
  invalid,
  json,
  jsonBody,
  limitArg,
  mimeType,
  object,
  outgoingMail,
  queryPath,
  remoteText,
  safeWebUrl,
  segment,
  stringArg,
  text,
  untrusted,
  unsupported,
  type JsonObject,
} from './provider-utils'

const MAIL_FIELDS =
  'id,conversationId,subject,from,toRecipients,ccRecipients,receivedDateTime,sentDateTime,hasAttachments,isDraft,bodyPreview,webLink'
const TEXT_BODY = { Prefer: 'outlook.body-content-type="text"' }
const address = (value: unknown) => {
  const email = object(object(value).emailAddress)
  return { name: remoteText(email.name, 200), address: remoteText(email.address, 320) }
}
const addresses = (value: unknown) => array(value).slice(0, 50).map(address)
function messageSummary(message: JsonObject) {
  return {
    id: remoteText(message.id, 2048),
    conversationId: remoteText(message.conversationId, 2048),
    subject: remoteText(message.subject, 1000),
    from: address(message.from),
    to: addresses(message.toRecipients),
    cc: addresses(message.ccRecipients),
    receivedAt: remoteText(message.receivedDateTime, 100),
    sentAt: remoteText(message.sentDateTime, 100),
    snippet: remoteText(message.bodyPreview, 500),
    hasAttachments: message.hasAttachments === true,
    draft: message.isDraft === true,
    webUrl: safeWebUrl(message.webLink),
  }
}
function attachmentSummary(attachment: JsonObject) {
  return {
    id: remoteText(attachment.id, 2048),
    name: remoteText(attachment.name, 255),
    mimeType: mimeType(attachment.contentType),
    size: typeof attachment.size === 'number' ? attachment.size : undefined,
    inline: attachment.isInline === true,
    kind:
      attachment['@odata.type'] === '#microsoft.graph.referenceAttachment'
        ? 'link'
        : attachment['@odata.type'] === '#microsoft.graph.itemAttachment'
          ? 'item'
          : 'file',
  }
}
export async function executeOutlook(
  operation: ConnectionOperation,
  args: JsonObject,
  transport: ConnectionTransport,
  signal: AbortSignal,
): Promise<unknown> {
  if (operation === 'mail.search') {
    checkArgs(args, ['query', 'folderId', 'limit', 'pageToken'])
    const search = stringArg(args, 'query', { optional: true, empty: true, max: 2048 }) ?? ''
    const folderId = idArg(args, 'folderId', true)
    const resource = folderId ? `/me/mailFolders/${segment(folderId)}/messages` : '/me/messages'
    const query = {
      $top: String(limitArg(args)),
      $select: MAIL_FIELDS,
      ...(search
        ? { $search: `"${search.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` }
        : { $orderby: 'receivedDateTime desc' }),
    }
    const page = await graphPage(transport, resource, query, args, signal, TEXT_BODY)
    return untrusted({
      service: 'outlook',
      messages: page.values.map(messageSummary),
      nextPageToken: page.nextPageToken,
    })
  }
  if (operation === 'mail.read') {
    checkArgs(args, ['messageId'])
    const messageId = idArg(args, 'messageId')!
    const resource = `/me/messages/${segment(messageId)}`
    const message = await json(
      transport,
      queryPath(resource, {
        $select: `${MAIL_FIELDS},body,internetMessageHeaders,bccRecipients,replyTo,internetMessageId`,
      }),
      signal,
      { headers: TEXT_BODY },
    )
    // List separately: inline-only attachments do not set hasAttachments.
    const attachments: ReturnType<typeof attachmentSummary>[] = []
    let pageToken: string | undefined
    do {
      const page = await graphPage(
        transport,
        `${resource}/attachments`,
        { $select: 'id,name,contentType,size,isInline', $top: '50' },
        { limit: 50, pageToken },
        signal,
      )
      attachments.push(...page.values.map(attachmentSummary))
      pageToken = page.nextPageToken
    } while (pageToken && attachments.length < 100)
    const body = object(message.body)
    const plain =
      text(body.contentType).toLowerCase() === 'text'
        ? remoteText(body.content)
        : htmlText(body.content)
    const wanted = new Set([
      'from',
      'to',
      'cc',
      'bcc',
      'reply-to',
      'subject',
      'date',
      'message-id',
      'in-reply-to',
      'references',
    ])
    return untrusted({
      service: 'outlook',
      message: {
        ...messageSummary(message),
        bcc: addresses(message.bccRecipients),
        replyTo: addresses(message.replyTo),
        internetMessageId: remoteText(message.internetMessageId, 2048),
        body: plain,
        bodyTruncated: text(body.content).length > PROVIDER_LIMITS.remoteText,
        headers: array(message.internetMessageHeaders)
          .map(object)
          .filter((item) => wanted.has(text(item.name).toLowerCase()))
          .slice(0, 20)
          .map((item) => ({
            name: remoteText(item.name, 100),
            value: remoteText(item.value, 2000),
          })),
        attachments,
        attachmentsTruncated: !!pageToken,
      },
    })
  }
  if (operation === 'mail.attachment') {
    checkArgs(args, ['messageId', 'attachmentId'])
    const messageId = idArg(args, 'messageId')!,
      attachmentId = idArg(args, 'attachmentId')!
    const resource = `/me/messages/${segment(messageId)}/attachments/${segment(attachmentId)}`
    const attachment = await json(
      transport,
      queryPath(resource, { $select: 'id,name,contentType,size,isInline' }),
      signal,
    )
    if (attachment['@odata.type'] === '#microsoft.graph.referenceAttachment')
      unsupported(
        'This attachment is a cloud link. Open the linked file through its connected drive to download it.',
      )
    if (Number(attachment.size) > PROVIDER_LIMITS.downloadBytes)
      throw new ConnectionError(
        'too-large',
        'The attachment exceeds 25 MiB. Download a smaller attachment.',
      )
    return binaryResult(
      attachment.name,
      attachment.contentType,
      await binary(transport, `${resource}/$value`, signal),
    )
  }
  if (operation === 'mail.draft' || operation === 'mail.send') {
    const mail = outgoingMail(args)
    const recipients = (values: string[]) =>
      values.map((address) => ({ emailAddress: { address } }))
    const message = {
      subject: mail.subject,
      body: { contentType: 'Text', content: mail.body },
      toRecipients: recipients(mail.to),
      ccRecipients: recipients(mail.cc),
      bccRecipients: recipients(mail.bcc),
      ...(mail.attachments.length
        ? {
            attachments: mail.attachments.map((attachment) => ({
              '@odata.type': '#microsoft.graph.fileAttachment',
              name: attachment.name,
              contentType: attachment.mimeType,
              contentBytes: Buffer.from(attachment.bytes).toString('base64'),
            })),
          }
        : {}),
    }
    const draft = operation === 'mail.draft'
    const result = await json(
      transport,
      draft ? '/me/messages' : '/me/sendMail',
      signal,
      jsonBody(draft ? message : { message, saveToSentItems: true }),
    )
    return untrusted({
      service: 'outlook',
      status: draft ? 'draft-created' : 'accepted',
      ...(draft
        ? { id: remoteText(result.id, 2048), webUrl: safeWebUrl(result.webLink) }
        : { note: 'Outlook accepted the send request. This does not confirm recipient delivery.' }),
    })
  }
  unsupported('This operation is not supported by Outlook.')
}

const DRIVE_FIELDS =
  'id,name,size,createdDateTime,lastModifiedDateTime,webUrl,file,folder,parentReference,description'
function driveFile(item: JsonObject) {
  const file = object(item.file),
    parent = object(item.parentReference)
  return {
    id: remoteText(item.id, 2048),
    name: remoteText(item.name, 255),
    size: typeof item.size === 'number' ? item.size : undefined,
    mimeType: mimeType(file.mimeType),
    folder: item.folder !== undefined && item.folder !== null,
    description: remoteText(item.description, 2000),
    createdAt: remoteText(item.createdDateTime, 100),
    modifiedTime: remoteText(item.lastModifiedDateTime, 100),
    webUrl: safeWebUrl(item.webUrl),
    parentId: remoteText(parent.id, 2048),
  }
}
export async function executeOneDrive(
  operation: ConnectionOperation,
  args: JsonObject,
  transport: ConnectionTransport,
  signal: AbortSignal,
): Promise<unknown> {
  if (operation === 'drive.search') {
    checkArgs(args, ['query', 'folderId', 'limit', 'pageToken'])
    const search = stringArg(args, 'query', { optional: true, empty: true, max: 2048 }) ?? ''
    const folderId = idArg(args, 'folderId', true)
    const parent = folderId ? `/me/drive/items/${segment(folderId)}` : '/me/drive/root'
    const resource = search
      ? `${parent}/search(q='${segment(search.replace(/'/g, "''"))}')`
      : `${parent}/children`
    const page = await graphPage(
      transport,
      resource,
      { $select: DRIVE_FIELDS, $top: String(limitArg(args)) },
      args,
      signal,
    )
    return untrusted({
      service: 'onedrive',
      files: page.values.map(driveFile),
      nextPageToken: page.nextPageToken,
    })
  }
  if (operation === 'drive.read') {
    checkArgs(args, ['fileId', 'mode', 'exportFormat'])
    const fileId = idArg(args, 'fileId')!
    const mode = enumArg(args, 'mode', ['metadata', 'text', 'download'] as const, 'metadata')!
    if (args.exportFormat !== undefined)
      invalid(
        'exportFormat applies only to Google-native files. OneDrive returns the original file format.',
      )
    const resource = `/me/drive/items/${segment(fileId)}`
    const file = await json(transport, queryPath(resource, { $select: DRIVE_FIELDS }), signal)
    if (mode === 'metadata') return untrusted({ service: 'onedrive', file: driveFile(file) })
    if (file.folder !== undefined && file.folder !== null)
      invalid('This item is a folder. List it with drive.search and its folderId.')
    if (Number(file.size) > PROVIDER_LIMITS.downloadBytes)
      throw new ConnectionError(
        'too-large',
        'The download exceeds 25 MiB. Download a smaller file.',
      )
    // Only the transport follows provider redirects, with bearer credentials stripped.
    return binaryResult(
      file.name,
      object(file.file).mimeType,
      await binary(transport, `${resource}/content`, signal),
      file.webUrl,
    )
  }
  if (operation === 'drive.upload') {
    checkArgs(args, ['name', 'content', 'encoding', 'mimeType', 'folderId', 'fileId'])
    const name = filenameArg(args),
      content = contentArg(args, PROVIDER_LIMITS.uploadBytes)
    if (/["*:<>?|]/.test(name) || /[. ]$/.test(name))
      invalid('The file name contains a character or trailing dot that OneDrive does not support.')
    const fileId = idArg(args, 'fileId', true),
      folderId = idArg(args, 'folderId', true)
    if (fileId && folderId)
      invalid('Updating a file uses fileId only. folderId is for creating a new file.')
    if (fileId) {
      const current = await json(
        transport,
        queryPath(`/me/drive/items/${segment(fileId)}`, { $select: 'id,name,folder' }),
        signal,
      )
      if (current.folder !== undefined && current.folder !== null)
        invalid('This item is a folder. Choose a file to replace its contents.')
      if (current.name !== name)
        invalid(
          'To update file contents, supply the current file name. This operation does not rename files.',
        )
    }
    const path = fileId
      ? `/me/drive/items/${segment(fileId)}/content`
      : queryPath(
          `${folderId ? `/me/drive/items/${segment(folderId)}` : '/me/drive/root'}:/${segment(name)}:/content`,
          { '@microsoft.graph.conflictBehavior': 'fail' },
        )
    const result = await json(transport, path, signal, {
      method: 'PUT',
      headers: { 'Content-Type': content.mimeType },
      body: Buffer.from(content.bytes),
    })
    return untrusted({
      service: 'onedrive',
      status: fileId ? 'updated' : 'created',
      file: driveFile(result),
    })
  }
  unsupported('This operation is not supported by OneDrive.')
}

function teamsTarget(args: JsonObject) {
  const chatId = idArg(args, 'chatId', true),
    teamId = idArg(args, 'teamId', true),
    channelId = idArg(args, 'channelId', true),
    replyToId = idArg(args, 'replyToId', true)
  if (chatId) {
    if (teamId || channelId || replyToId)
      invalid('For a chat, supply chatId only. replyToId is supported for channel threads.')
    return { resource: `/chats/${segment(chatId)}/messages`, chatId }
  }
  if (!teamId || !channelId) invalid('Supply either chatId or both teamId and channelId.')
  return {
    resource: `/teams/${segment(teamId)}/channels/${segment(channelId)}/messages${replyToId ? `/${segment(replyToId)}/replies` : ''}`,
    teamId,
    channelId,
    ...(replyToId ? { replyToId } : {}),
  }
}
function teamsMessage(message: JsonObject) {
  const sender = object(object(message.from).user),
    body = object(message.body)
  return {
    id: remoteText(message.id, 2048),
    replyToId: remoteText(message.replyToId, 2048),
    subject: remoteText(message.subject, 500),
    body:
      text(body.contentType).toLowerCase() === 'text'
        ? remoteText(body.content, 2000)
        : htmlText(body.content, 2000),
    bodyTruncated: text(body.content).length > 2000,
    from: { id: remoteText(sender.id, 2048), name: remoteText(sender.displayName, 200) },
    createdAt: remoteText(message.createdDateTime, 100),
    modifiedAt: remoteText(message.lastModifiedDateTime, 100),
    deletedAt: remoteText(message.deletedDateTime, 100),
    webUrl: safeWebUrl(message.webUrl),
    attachments: array(message.attachments)
      .slice(0, 10)
      .map((value) => {
        const attachment = object(value)
        return {
          id: remoteText(attachment.id, 2048),
          name: remoteText(attachment.name, 255),
          contentType: remoteText(attachment.contentType, 200),
        }
      }),
  }
}
const escapeHtml = (value: string) =>
  value
    .replace(
      /[&<>"']/g,
      (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
    )
    .replace(/\r\n|\r|\n/g, '<br>')
export async function executeTeams(
  operation: ConnectionOperation,
  args: JsonObject,
  transport: ConnectionTransport,
  signal: AbortSignal,
): Promise<unknown> {
  try {
    if (operation === 'teams.chats') {
      checkArgs(args, ['limit', 'pageToken'])
      const page = await graphPage(
        transport,
        '/me/chats',
        { $top: String(limitArg(args)), $expand: 'members' },
        args,
        signal,
      )
      return untrusted({
        service: 'teams',
        chats: page.values.map((chat) => ({
          id: remoteText(chat.id, 2048),
          topic: remoteText(chat.topic, 500),
          type: remoteText(chat.chatType, 100),
          webUrl: safeWebUrl(chat.webUrl),
          updatedAt: remoteText(chat.lastUpdatedDateTime, 100),
          members: array(chat.members)
            .slice(0, 25)
            .map((value) => {
              const member = object(value)
              return {
                name: remoteText(member.displayName, 200),
                email: remoteText(member.email, 320),
              }
            }),
          membersTruncated: !!chat['members@odata.nextLink'],
        })),
        nextPageToken: page.nextPageToken,
      })
    }
    if (operation === 'teams.teams') {
      checkArgs(args, ['limit', 'pageToken'])
      // joinedTeams does not support $top; graphPage locally pages a bounded response.
      const page = await graphPage(transport, '/me/joinedTeams', {}, args, signal)
      return untrusted({
        service: 'teams',
        teams: page.values.map((team) => ({
          id: remoteText(team.id, 2048),
          name: remoteText(team.displayName, 500),
          description: remoteText(team.description, 2000),
          archived: team.isArchived === true,
        })),
        nextPageToken: page.nextPageToken,
      })
    }
    if (operation === 'teams.channels') {
      checkArgs(args, ['teamId', 'limit', 'pageToken'])
      const teamId = idArg(args, 'teamId')!
      const page = await graphPage(
        transport,
        `/teams/${segment(teamId)}/channels`,
        { $select: 'id,displayName,description,membershipType,webUrl' },
        args,
        signal,
      )
      return untrusted({
        service: 'teams',
        teamId,
        channels: page.values.map((channel) => ({
          id: remoteText(channel.id, 2048),
          name: remoteText(channel.displayName, 500),
          description: remoteText(channel.description, 2000),
          type: remoteText(channel.membershipType, 100),
          webUrl: safeWebUrl(channel.webUrl),
        })),
        nextPageToken: page.nextPageToken,
      })
    }
    if (operation === 'teams.messages') {
      checkArgs(args, ['chatId', 'teamId', 'channelId', 'replyToId', 'limit', 'pageToken'])
      const { resource, ...target } = teamsTarget(args)
      const page = await graphPage(
        transport,
        resource,
        { $top: String(limitArg(args)) },
        args,
        signal,
      )
      return untrusted({
        service: 'teams',
        ...target,
        messages: page.values.map(teamsMessage),
        nextPageToken: page.nextPageToken,
      })
    }
    if (operation === 'teams.send') {
      checkArgs(args, ['chatId', 'teamId', 'channelId', 'replyToId', 'body'])
      const { resource, ...target } = teamsTarget(args)
      const body = stringArg(args, 'body', { max: 20_000, multiline: true })!
      const html = escapeHtml(body)
      if (Buffer.byteLength(html, 'utf8') > 24 * 1024)
        throw new ConnectionError(
          'too-large',
          'The Teams message exceeds 24 KiB after formatting. Send a shorter message.',
        )
      const result = await json(
        transport,
        resource,
        signal,
        jsonBody({ body: { contentType: 'html', content: html } }),
      )
      return untrusted({
        service: 'teams',
        status: 'sent',
        ...target,
        id: remoteText(result.id, 2048),
        createdAt: remoteText(result.createdDateTime, 100),
        webUrl: safeWebUrl(result.webUrl),
      })
    }
    unsupported('This operation is not supported by Microsoft Teams.')
  } catch (error) {
    if (error instanceof ConnectionError && error.code === 'permission-denied')
      throw new ConnectionError(
        'permission-denied',
        'Microsoft Teams requires a work or school account, access to the selected chat or channel, and the requested Teams permissions. Reconnect in Settings → Connections; ask your administrator if consent is restricted.',
      )
    throw error
  }
}
