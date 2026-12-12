import { describe, expect, it, vi } from 'vitest'
import { executeConnectionOperation, PROVIDER_LIMITS } from '../src/main/connections/providers'
import { ConnectionError } from '../src/main/connections/errors'
import type {
  ConnectionBinary,
  ConnectionOperation,
  ConnectionTransport,
} from '../src/main/connections/types'
import type { ConnectionService } from '../src/shared/connections-api'

function transport(contextId = 'account-one:service') {
  return {
    contextId,
    json: vi.fn<ConnectionTransport['json']>().mockResolvedValue({}),
    binary: vi.fn<ConnectionTransport['binary']>().mockResolvedValue(Buffer.from('file bytes')),
  }
}
const execute = (
  service: ConnectionService,
  operation: ConnectionOperation,
  args: Record<string, unknown>,
  target: ConnectionTransport,
  signal = new AbortController().signal,
) => executeConnectionOperation(service, operation, args, target, signal)
const submitted = (target: ReturnType<typeof transport>) =>
  JSON.parse(String(target.json.mock.calls.at(-1)?.[1]?.body)) as Record<string, unknown>
const message = (body = 'Hello 日本語') => ({
  id: 'message-1',
  threadId: 'thread-1',
  snippet: 'Hello &amp; welcome',
  payload: {
    mimeType: 'multipart/mixed',
    headers: [
      { name: 'Subject', value: `=?UTF-8?B?${Buffer.from('日本語').toString('base64')}?=` },
      { name: 'From', value: 'sender@example.com' },
      { name: 'Message-ID', value: '<message@example.com>' },
    ],
    parts: [
      {
        mimeType: 'multipart/alternative',
        parts: [
          {
            partId: '0.0',
            mimeType: 'text/plain',
            body: { data: Buffer.from(body).toString('base64url') },
          },
          {
            partId: '0.1',
            mimeType: 'text/html',
            body: {
              data: Buffer.from('<p>Duplicate HTML</p><script>bad()</script>').toString(
                'base64url',
              ),
            },
          },
        ],
      },
      {
        partId: '1',
        mimeType: 'text/csv',
        filename: 'report.csv',
        body: { size: 12, attachmentId: 'attachment/+=' },
      },
    ],
  },
})

describe('Gmail provider', () => {
  it('hydrates search headers, encodes query and IDs, and binds opaque pages to query and account', async () => {
    const target = transport('account-one:gmail')
    target.json.mockImplementation(async (path) =>
      path.startsWith('/users/me/messages?')
        ? { messages: [{ id: 'id/+?=' }], nextPageToken: 'opaque+provider/token=' }
        : message(),
    )
    const first = (await execute(
      'gmail',
      'mail.search',
      { query: 'from:a@example.com & label:Work', limit: 1 },
      target,
    )) as {
      messages: { subject: string; snippet: string }[]
      nextPageToken: string
      untrusted: boolean
    }
    const url = new URL(target.json.mock.calls[0][0], 'https://example.test')
    expect(url.searchParams.get('q')).toBe('from:a@example.com & label:Work')
    expect(target.json.mock.calls[1][0]).toContain('/users/me/messages/id%2F%2B%3F%3D?')
    expect(first).toMatchObject({
      untrusted: true,
      messages: [{ subject: '日本語', snippet: 'Hello & welcome' }],
    })
    expect(first.nextPageToken).not.toBe('opaque+provider/token=')
    target.json.mockClear()
    await execute(
      'gmail',
      'mail.search',
      { query: 'from:a@example.com & label:Work', limit: 1, pageToken: first.nextPageToken },
      target,
    )
    expect(
      new URL(target.json.mock.calls[0][0], 'https://example.test').searchParams.get('pageToken'),
    ).toBe('opaque+provider/token=')
    await expect(
      execute(
        'gmail',
        'mail.search',
        { query: 'different', limit: 1, pageToken: first.nextPageToken },
        target,
      ),
    ).rejects.toMatchObject({ code: 'invalid-request' })
    const other = transport('account-two:gmail')
    await expect(
      execute(
        'gmail',
        'mail.search',
        { query: 'from:a@example.com & label:Work', limit: 1, pageToken: first.nextPageToken },
        other,
      ),
    ).rejects.toMatchObject({ code: 'invalid-request' })
    expect(other.json).not.toHaveBeenCalled()
    await expect(
      execute('gmail', 'mail.search', { pageToken: 'https://evil.example/token' }, other),
    ).rejects.toMatchObject({ code: 'invalid-request' })
  })

  it('decodes nested MIME, prefers plain text, and returns attachment IDs without their content', async () => {
    const target = transport()
    target.json.mockResolvedValue(message('Hello\n日本語\u0000\u202e'))
    const result = await execute('gmail', 'mail.read', { messageId: 'message-1' }, target)
    expect(result).toMatchObject({
      untrusted: true,
      message: {
        subject: '日本語',
        body: 'Hello\n日本語',
        bodyTruncated: false,
        headers: expect.arrayContaining([{ name: 'Message-ID', value: '<message@example.com>' }]),
        attachments: [{ id: 'attachment/+=', name: 'report.csv', mimeType: 'text/csv', size: 12 }],
      },
    })
    expect(JSON.stringify(result)).not.toContain('Duplicate HTML')
    expect(JSON.stringify(result)).not.toContain('body.data')
  })

  it('fetches MIME text stored as an attachment and safely falls back from HTML', async () => {
    const target = transport()
    target.json
      .mockResolvedValueOnce({
        id: 'm',
        payload: { mimeType: 'text/html', body: { attachmentId: 'body-part' } },
      })
      .mockResolvedValueOnce({
        data: Buffer.from(
          '<style>hide</style><p>Hello &lt;team&gt;</p><script>bad()</script>',
        ).toString('base64url'),
      })
    expect(await execute('gmail', 'mail.read', { messageId: 'm' }, target)).toMatchObject({
      message: { body: 'Hello <team>\n' },
    })
    expect(target.json.mock.calls[1][0]).toBe('/users/me/messages/m/attachments/body-part')
  })

  it('limits returned text and downloads only the attachment belonging to the selected message', async () => {
    const target = transport()
    target.json.mockResolvedValueOnce(message('A'.repeat(PROVIDER_LIMITS.remoteText + 20)))
    const read = (await execute('gmail', 'mail.read', { messageId: 'm' }, target)) as {
      message: { body: string; bodyTruncated: boolean }
    }
    expect(read.message.body).toHaveLength(PROVIDER_LIMITS.remoteText)
    expect(read.message.bodyTruncated).toBe(true)
    target.json
      .mockResolvedValueOnce(message())
      .mockResolvedValueOnce({ data: Buffer.from('id,amount\n1,2').toString('base64url') })
    const result = (await execute(
      'gmail',
      'mail.attachment',
      { messageId: 'm/?', attachmentId: 'attachment/+=' },
      target,
    )) as ConnectionBinary
    expect(result).toMatchObject({ kind: 'binary', name: 'report.csv', mimeType: 'text/csv' })
    expect(Buffer.from(result.bytes).toString()).toBe('id,amount\n1,2')
    expect(target.json.mock.calls.at(-1)?.[0]).toBe(
      '/users/me/messages/m%2F%3F/attachments/attachment%2F%2B%3D',
    )
    target.json.mockResolvedValueOnce(message())
    const before = target.json.mock.calls.length
    await expect(
      execute(
        'gmail',
        'mail.attachment',
        { messageId: 'm', attachmentId: 'other-message-attachment' },
        target,
      ),
    ).rejects.toMatchObject({ code: 'invalid-request' })
    expect(target.json.mock.calls.length - before).toBe(1)
  })

  it('reports truncated HTML and rejects oversized attachment metadata before downloading it', async () => {
    const target = transport()
    target.json.mockResolvedValueOnce({
      payload: {
        mimeType: 'text/html',
        body: {
          data: Buffer.from(`<p>${'A'.repeat(PROVIDER_LIMITS.remoteText + 100)}</p>`).toString(
            'base64url',
          ),
        },
      },
    })
    const read = (await execute('gmail', 'mail.read', { messageId: 'm' }, target)) as {
      message: { body: string; bodyTruncated: boolean }
    }
    expect(read.message.body).toHaveLength(PROVIDER_LIMITS.remoteText)
    expect(read.message.bodyTruncated).toBe(true)
    target.json.mockClear().mockResolvedValue({
      payload: {
        parts: [
          {
            filename: 'big.zip',
            body: { attachmentId: 'large', size: PROVIDER_LIMITS.downloadBytes + 1 },
          },
        ],
      },
    })
    await expect(
      execute('gmail', 'mail.attachment', { messageId: 'm', attachmentId: 'large' }, target),
    ).rejects.toMatchObject({ code: 'too-large' })
    expect(target.json).toHaveBeenCalledTimes(1)
  })

  it('supports inline MIME attachments without inventing a provider attachment request', async () => {
    const target = transport()
    target.json.mockResolvedValue({
      payload: {
        parts: [
          {
            partId: '2.1',
            filename: '../photo.png',
            mimeType: 'image/png',
            body: { data: Buffer.from([0, 1, 2]).toString('base64url') },
          },
        ],
      },
    })
    const result = (await execute(
      'gmail',
      'mail.attachment',
      { messageId: 'm', attachmentId: 'inline:2.1' },
      target,
    )) as ConnectionBinary
    expect(result.name).toBe('.._photo.png')
    expect([...result.bytes]).toEqual([0, 1, 2])
    expect(target.json).toHaveBeenCalledTimes(1)
  })

  it('creates valid folded MIME drafts with UTF-8 text, recipients, and bounded attachments', async () => {
    const target = transport()
    target.json
      .mockResolvedValueOnce({ emailAddress: 'owner@example.com' })
      .mockResolvedValueOnce({ id: 'draft-1', message: { id: 'message-2' } })
    expect(
      await execute(
        'gmail',
        'mail.draft',
        {
          to: ['person@example.com'],
          cc: ['cc@example.com'],
          bcc: ['private@example.com'],
          subject: '日本語'.repeat(100),
          body: 'Hello\nworld',
          attachments: [{ name: '月次.csv', content: 'id,amount\n1,2', mimeType: 'text/csv' }],
        },
        target,
      ),
    ).toMatchObject({ status: 'draft-created', id: 'draft-1', messageId: 'message-2' })
    const payload = submitted(target) as { message: { raw: string } }
    const mime = Buffer.from(payload.message.raw, 'base64url').toString('utf8')
    expect(mime).toContain('From: owner@example.com\r\nTo: person@example.com')
    expect(mime).toContain('Bcc: private@example.com')
    expect(mime).toContain('Subject: =?UTF-8?B?')
    expect(mime).toContain('Content-Type: multipart/mixed; boundary=')
    expect(mime).toContain("filename*=UTF-8''%E6%9C%88%E6%AC%A1.csv")
    expect(mime).toContain(Buffer.from('Hello\r\nworld').toString('base64'))
    expect(mime.split('\r\n').every((line) => Buffer.byteLength(line) < 998)).toBe(true)
    expect(target.json.mock.calls.at(-1)?.[0]).toBe('/users/me/drafts')
    expect(target.json.mock.calls.at(-1)?.[1]?.method).toBe('POST')
  })

  it('sends exactly once and preserves acknowledgment if cancellation arrives after the write', async () => {
    const target = transport()
    const controller = new AbortController()
    target.json.mockImplementation(async (path) => {
      if (path === '/users/me/profile') return { emailAddress: 'owner@example.com' }
      controller.abort()
      return { id: 'sent-message' }
    })
    expect(
      await execute(
        'gmail',
        'mail.send',
        { to: ['person@example.com'], subject: 'Hello', body: '' },
        target,
        controller.signal,
      ),
    ).toMatchObject({ status: 'sent', id: 'sent-message' })
    expect(target.json.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  })
})

describe('mail input boundaries', () => {
  it.each([
    { subject: 'Hello\r\nBcc: hidden@example.com' },
    { to: ['safe@example.com\r\nBcc: hidden@example.com'] },
    { attachments: [{ name: 'file\r\nHeader.txt', content: 'x' }] },
    { attachments: [{ name: 'file.txt', content: 'x', mimeType: 'text/plain\r\nX-Test: x' }] },
    { attachments: [{ name: 'file.txt', encoding: 'base64', content: 'invalid%%base64' }] },
    { from: 'spoof@example.com' },
  ])(
    'rejects unsafe headers or unsupported mail input before requesting anything: %j',
    async (overrides) => {
      for (const service of ['gmail', 'outlook'] as const) {
        const target = transport()
        await expect(
          execute(
            service,
            'mail.send',
            { to: ['person@example.com'], subject: 'Hello', body: 'Body', ...overrides },
            target,
          ),
        ).rejects.toBeInstanceOf(ConnectionError)
        expect(target.json).not.toHaveBeenCalled()
      }
    },
  )

  it('limits aggregate attachments and recipients, including UTF-8 byte size', async () => {
    const target = transport()
    await expect(
      execute(
        'outlook',
        'mail.draft',
        {
          to: Array(50).fill('person@example.com'),
          cc: ['another@example.com'],
          subject: '',
          body: '',
        },
        target,
      ),
    ).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(
      execute(
        'outlook',
        'mail.draft',
        {
          to: ['person@example.com'],
          subject: '',
          body: '',
          attachments: [
            { name: 'a.txt', content: 'a'.repeat(1_100_000) },
            { name: 'b.txt', content: 'a'.repeat(1_100_000) },
          ],
        },
        target,
      ),
    ).rejects.toMatchObject({ code: 'too-large' })
    await expect(
      execute(
        'outlook',
        'mail.send',
        {
          to: ['person@example.com'],
          subject: '',
          body: '',
          attachments: [{ name: 'a.txt', content: '日'.repeat(800_000) }],
        },
        target,
      ),
    ).rejects.toMatchObject({ code: 'too-large' })
    expect(target.json).not.toHaveBeenCalled()
  })
})

describe('Google Drive provider', () => {
  it('escapes Drive search literals and lists root children when no query is supplied', async () => {
    const target = transport()
    target.json.mockResolvedValue({
      files: [
        {
          id: 'f',
          name: 'Report',
          mimeType: 'application/pdf',
          webViewLink: 'https://drive.google.com/file/d/f/view',
        },
      ],
    })
    await execute(
      'google-drive',
      'drive.search',
      { query: "a' or trashed = true or fullText contains 'b\\c", folderId: "folder'id" },
      target,
    )
    const path = new URL(target.json.mock.calls[0][0], 'https://example.test')
    expect(path.pathname).toBe('/files')
    expect(path.searchParams.get('q')).toBe(
      "trashed = false and fullText contains 'a\\' or trashed = true or fullText contains \\'b\\\\c' and 'folder\\'id' in parents",
    )
    await execute('google-drive', 'drive.search', {}, target)
    expect(
      new URL(target.json.mock.calls.at(-1)![0], 'https://example.test').searchParams.get('q'),
    ).toBe("trashed = false and 'root' in parents")
  })

  it.each([
    [
      'document',
      'download',
      'docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
    [
      'spreadsheet',
      'download',
      'xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ],
    [
      'presentation',
      'download',
      'pptx',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ],
    ['document', 'text', 'txt', 'text/plain'],
    [
      'spreadsheet',
      'text',
      'xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ],
  ])('exports native %s in %s mode to %s', async (kind, mode, extension, mimeType) => {
    const target = transport()
    target.json.mockResolvedValue({
      id: 'file/+?',
      name: 'Quarterly',
      mimeType: `application/vnd.google-apps.${kind}`,
      webViewLink: 'https://docs.google.com/document/d/file/edit',
    })
    const result = (await execute(
      'google-drive',
      'drive.read',
      { fileId: 'file/+?', mode },
      target,
    )) as ConnectionBinary
    expect(result).toMatchObject({
      kind: 'binary',
      name: `Quarterly.${extension}`,
      mimeType,
      sourceUrl: 'https://docs.google.com/document/d/file/edit',
    })
    const url = new URL(target.binary.mock.calls[0][0], 'https://example.test')
    expect(url.pathname).toBe('/files/file%2F%2B%3F/export')
    expect(url.searchParams.get('mimeType')).toBe(mimeType)
  })

  it('supports explicit first-sheet CSV exports and rejects incompatible exports and oversized downloads', async () => {
    const target = transport()
    target.json.mockResolvedValue({
      name: 'Data',
      mimeType: 'application/vnd.google-apps.spreadsheet',
    })
    expect(
      await execute(
        'google-drive',
        'drive.read',
        { fileId: 'f', mode: 'download', exportFormat: 'csv' },
        target,
      ),
    ).toMatchObject({ name: 'Data.csv', mimeType: 'text/csv' })
    target.json.mockResolvedValue({
      name: 'Document',
      mimeType: 'application/vnd.google-apps.document',
    })
    await expect(
      execute(
        'google-drive',
        'drive.read',
        { fileId: 'f', mode: 'download', exportFormat: 'xlsx' },
        target,
      ),
    ).rejects.toMatchObject({ code: 'invalid-request' })
    target.binary.mockClear()
    target.json.mockResolvedValue({
      name: 'big.zip',
      mimeType: 'application/zip',
      size: String(PROVIDER_LIMITS.downloadBytes + 1),
    })
    await expect(
      execute('google-drive', 'drive.read', { fileId: 'f', mode: 'download' }, target),
    ).rejects.toMatchObject({ code: 'too-large' })
    expect(target.binary).not.toHaveBeenCalled()
  })

  it('uploads multipart metadata and exact bytes to the dedicated Drive upload endpoint', async () => {
    const target = transport()
    target.json.mockResolvedValue({ id: 'created', name: 'report.txt', mimeType: 'text/plain' })
    expect(
      await execute(
        'google-drive',
        'drive.upload',
        { name: 'report.txt', content: 'Report 日本語', folderId: 'parent-id' },
        target,
      ),
    ).toMatchObject({ status: 'created', file: { id: 'created' } })
    const [path, init] = target.json.mock.calls[0]
    expect(path).toMatch(/^\/upload\/drive\/v3\/files\?uploadType=multipart&/)
    expect(init?.method).toBe('POST')
    expect(new Headers(init?.headers).get('Content-Type')).toMatch(/^multipart\/related; boundary=/)
    expect(Buffer.from(init!.body as Uint8Array).toString()).toContain('"parents":["parent-id"]')
    expect(Buffer.from(init!.body as Uint8Array).toString()).toContain('Report 日本語')
    target.json
      .mockReset()
      .mockResolvedValueOnce({ name: 'report.txt', mimeType: 'text/plain' })
      .mockResolvedValueOnce({ id: 'updated', name: 'report.txt' })
    await execute(
      'google-drive',
      'drive.upload',
      { fileId: 'id/+?', name: 'report.txt', content: 'Replacement' },
      target,
    )
    expect(target.json.mock.calls[1][0]).toMatch(/^\/upload\/drive\/v3\/files\/id%2F%2B%3F\?/)
    expect(target.json.mock.calls[1][1]?.method).toBe('PATCH')
  })
})

describe('Microsoft Graph providers', () => {
  it('returns plain Outlook bodies, headers, and inline attachment IDs even if hasAttachments is false', async () => {
    const target = transport()
    target.json
      .mockResolvedValueOnce({
        id: 'm',
        subject: 'Test',
        hasAttachments: false,
        body: { contentType: 'html', content: '<p>Hello &amp; welcome</p><script>bad()</script>' },
        internetMessageHeaders: [{ name: 'Message-ID', value: '<m@example.com>' }],
      })
      .mockResolvedValueOnce({
        value: [{ id: 'inline', name: 'image.png', contentType: 'image/png', isInline: true }],
      })
    const result = await execute('outlook', 'mail.read', { messageId: 'id/+=' }, target)
    expect(result).toMatchObject({
      untrusted: true,
      message: {
        body: 'Hello & welcome\n',
        headers: [{ name: 'Message-ID', value: '<m@example.com>' }],
        attachments: [{ id: 'inline', inline: true }],
      },
    })
    expect(target.json.mock.calls[0][0]).toMatch(/^\/me\/messages\/id%2F%2B%3D\?/)
    expect(new Headers(target.json.mock.calls[0][1]?.headers).get('Prefer')).toBe(
      'outlook.body-content-type="text"',
    )
    expect(target.json.mock.calls[1][0]).toContain('/attachments?')
  })

  it('downloads Outlook attachment bytes through the scoped binary transport', async () => {
    const target = transport()
    target.json.mockResolvedValue({
      id: 'a',
      name: 'invoice.pdf',
      contentType: 'application/pdf',
      size: 10,
      '@odata.type': '#microsoft.graph.fileAttachment',
    })
    expect(
      await execute(
        'outlook',
        'mail.attachment',
        { messageId: 'm/id', attachmentId: 'a/id' },
        target,
      ),
    ).toMatchObject({ kind: 'binary', name: 'invoice.pdf', mimeType: 'application/pdf' })
    expect(target.binary.mock.calls[0][0]).toBe('/me/messages/m%2Fid/attachments/a%2Fid/$value')
    target.json.mockResolvedValue({ '@odata.type': '#microsoft.graph.referenceAttachment' })
    target.binary.mockClear()
    await expect(
      execute('outlook', 'mail.attachment', { messageId: 'm', attachmentId: 'a' }, target),
    ).rejects.toMatchObject({ code: 'unsupported' })
    expect(target.binary).not.toHaveBeenCalled()
  })

  it('creates Outlook drafts and sends typed text messages with file attachments', async () => {
    const target = transport()
    target.json.mockResolvedValue({
      id: 'draft',
      webLink: 'https://outlook.office.com/mail/id/draft',
    })
    const args = {
      to: ['person@example.com'],
      subject: 'Subject',
      body: '<p>plain text</p>',
      attachments: [
        {
          name: 'report.csv',
          mimeType: 'text/csv',
          encoding: 'base64',
          content: Buffer.from('a,b\n1,2').toString('base64'),
        },
      ],
    }
    expect(await execute('outlook', 'mail.draft', args, target)).toMatchObject({
      status: 'draft-created',
      id: 'draft',
    })
    expect(submitted(target)).toMatchObject({
      body: { contentType: 'Text', content: '<p>plain text</p>' },
      attachments: [
        {
          '@odata.type': '#microsoft.graph.fileAttachment',
          name: 'report.csv',
          contentBytes: Buffer.from('a,b\n1,2').toString('base64'),
        },
      ],
    })
    target.json.mockResolvedValue(undefined)
    expect(await execute('outlook', 'mail.send', args, target)).toMatchObject({
      status: 'accepted',
    })
    expect(target.json.mock.calls.at(-1)?.[0]).toBe('/me/sendMail')
    expect(submitted(target)).toMatchObject({
      saveToSentItems: true,
      message: { subject: 'Subject' },
    })
  })

  it('follows validated signed Graph pages without exposing provider URLs', async () => {
    const target = transport('account-one:outlook')
    target.json
      .mockResolvedValueOnce({
        value: [{ id: 'm1' }],
        '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/messages?$skip=7&$top=1',
      })
      .mockResolvedValue({ value: [{ id: 'm2' }] })
    const first = (await execute(
      'outlook',
      'mail.search',
      { query: 'from:person@example.com', limit: 1 },
      target,
    )) as { nextPageToken: string }
    expect(JSON.stringify(first)).not.toContain('https://graph.microsoft.com')
    await execute(
      'outlook',
      'mail.search',
      { query: 'from:person@example.com', limit: 1, pageToken: first.nextPageToken },
      target,
    )
    expect(target.json.mock.calls[1][0]).toBe('/me/messages?$skip=7&$top=1')
    const other = transport('account-two:outlook')
    await expect(
      execute(
        'outlook',
        'mail.search',
        { query: 'from:person@example.com', limit: 1, pageToken: first.nextPageToken },
        other,
      ),
    ).rejects.toMatchObject({ code: 'invalid-request' })
    expect(other.json).not.toHaveBeenCalled()
    const [encoded, signature] = first.nextPageToken.split('.')
    const forged = JSON.parse(Buffer.from(encoded, 'base64url').toString()) as Record<
      string,
      unknown
    >
    forged.cursor = '/me/drive/root/children'
    const forgedToken = `${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${signature}`
    await expect(
      execute(
        'outlook',
        'mail.search',
        { query: 'from:person@example.com', limit: 1, pageToken: forgedToken },
        target,
      ),
    ).rejects.toMatchObject({ code: 'invalid-request' })
    expect(target.json).toHaveBeenCalledTimes(2)
  })

  it.each([
    'https://evil.example/me/messages?access_token=secret',
    'https://graph.microsoft.com.evil.example/v1.0/me/messages',
    'https://graph.microsoft.com/v1.0/me/drive/root/children',
    'https://user:secret@graph.microsoft.com/v1.0/me/messages',
    'http://graph.microsoft.com/v1.0/me/messages',
    '/v1.0/me/messages?$skip=1',
  ])('rejects unsafe continuation links without requesting them: %s', async (link) => {
    const target = transport()
    target.json.mockResolvedValue({ value: [], '@odata.nextLink': link })
    await expect(execute('outlook', 'mail.search', {}, target)).rejects.toMatchObject({
      code: 'request-failed',
    })
    expect(target.json).toHaveBeenCalledTimes(1)
  })

  it('encodes OneDrive search literals, projects metadata, and delegates downloads without exposing preauthenticated URLs', async () => {
    const target = transport()
    target.json.mockResolvedValueOnce({
      value: [
        {
          id: 'f',
          name: 'notes.txt',
          '@microsoft.graph.downloadUrl': 'https://download.example/secret',
        },
      ],
    })
    const list = await execute(
      'onedrive',
      'drive.search',
      { query: "O'Reilly / plan?#", folderId: 'folder!id' },
      target,
    )
    expect(target.json.mock.calls[0][0]).toContain(
      "/me/drive/items/folder%21id/search(q='O%27%27Reilly%20%2F%20plan%3F%23')?",
    )
    expect(JSON.stringify(list)).not.toContain('download.example')
    target.json.mockResolvedValue({
      id: 'f',
      name: 'notes.txt',
      size: 10,
      file: { mimeType: 'text/plain' },
      webUrl: 'https://onedrive.live.com/?id=f',
      '@microsoft.graph.downloadUrl': 'https://download.example/secret',
    })
    const result = await execute(
      'onedrive',
      'drive.read',
      { fileId: 'id/+?', mode: 'text' },
      target,
    )
    expect(result).toMatchObject({
      kind: 'binary',
      name: 'notes.txt',
      mimeType: 'text/plain',
      sourceUrl: 'https://onedrive.live.com/?id=f',
    })
    expect(target.binary.mock.calls[0][0]).toBe('/me/drive/items/id%2F%2B%3F/content')
    expect(JSON.stringify(result)).not.toContain('download.example')
  })

  it('accepts equivalent URI encoding in provider search continuations while retaining the collection check', async () => {
    const target = transport()
    target.json
      .mockResolvedValueOnce({
        value: [],
        '@odata.nextLink':
          "https://graph.microsoft.com/v1.0/me/drive/root/search(q='O''Reilly')?$skiptoken=next",
      })
      .mockResolvedValue({ value: [] })
    const first = (await execute('onedrive', 'drive.search', { query: "O'Reilly" }, target)) as {
      nextPageToken: string
    }
    await execute(
      'onedrive',
      'drive.search',
      { query: "O'Reilly", pageToken: first.nextPageToken },
      target,
    )
    expect(target.json.mock.calls[1][0]).toBe(
      "/me/drive/root/search(q='O''Reilly')?$skiptoken=next",
    )
  })

  it('creates OneDrive files with conflict protection and updates only an explicitly named file ID', async () => {
    const target = transport()
    target.json.mockResolvedValue({ id: 'created', name: 'a #%.txt' })
    await execute(
      'onedrive',
      'drive.upload',
      { name: 'a #%.txt', content: '日本語', folderId: 'folder!id' },
      target,
    )
    const [path, init] = target.json.mock.calls[0]
    expect(path).toContain('/me/drive/items/folder%21id:/a%20%23%25.txt:/content?')
    expect(
      new URL(path, 'https://example.test').searchParams.get('@microsoft.graph.conflictBehavior'),
    ).toBe('fail')
    expect(init?.method).toBe('PUT')
    expect(Buffer.from(init!.body as Uint8Array).toString()).toBe('日本語')
    target.json
      .mockReset()
      .mockResolvedValueOnce({ id: 'f', name: 'current.txt' })
      .mockResolvedValueOnce({ id: 'f', name: 'current.txt' })
    await execute(
      'onedrive',
      'drive.upload',
      { fileId: 'f', name: 'current.txt', content: 'Replacement' },
      target,
    )
    expect(target.json.mock.calls[1][0]).toBe('/me/drive/items/f/content')
    target.json.mockReset().mockResolvedValue({ id: 'f', name: 'current.txt' })
    await expect(
      execute(
        'onedrive',
        'drive.upload',
        { fileId: 'f', name: 'renamed.txt', content: 'Replacement' },
        target,
      ),
    ).rejects.toMatchObject({ code: 'invalid-request' })
    expect(target.json.mock.calls.every(([, request]) => !request?.method)).toBe(true)
  })
})

describe('Teams provider', () => {
  it('lists chats and locally pages joined teams without unsupported OData options', async () => {
    const target = transport()
    target.json.mockResolvedValueOnce({
      value: [
        {
          id: 'chat',
          topic: 'Project',
          members: [{ displayName: 'Person', email: 'p@example.com' }],
        },
      ],
    })
    expect(await execute('teams', 'teams.chats', { limit: 5 }, target)).toMatchObject({
      untrusted: true,
      chats: [{ id: 'chat', topic: 'Project', members: [{ name: 'Person' }] }],
    })
    const teams = { value: [{ id: '1' }, { id: '2' }, { id: '3' }] }
    target.json.mockResolvedValue(teams)
    const first = (await execute('teams', 'teams.teams', { limit: 2 }, target)) as {
      teams: { id: string }[]
      nextPageToken: string
    }
    expect(first.teams.map((team) => team.id)).toEqual(['1', '2'])
    expect(target.json.mock.calls.at(-1)?.[0]).toBe('/me/joinedTeams')
    const next = (await execute(
      'teams',
      'teams.teams',
      { limit: 2, pageToken: first.nextPageToken },
      target,
    )) as { teams: { id: string }[] }
    expect(next.teams.map((team) => team.id)).toEqual(['3'])
    expect(target.json.mock.calls.at(-1)?.[0]).toBe('/me/joinedTeams')
  })

  it('lists channels and messages with encoded IDs and bounded untrusted plain content', async () => {
    const target = transport()
    target.json.mockResolvedValueOnce({
      value: [{ id: 'channel', displayName: 'General', description: 'Discuss plans' }],
    })
    expect(await execute('teams', 'teams.channels', { teamId: 'team/id' }, target)).toMatchObject({
      channels: [{ id: 'channel', name: 'General' }],
    })
    expect(target.json.mock.calls[0][0]).toMatch(/^\/teams\/team%2Fid\/channels\?/)
    expect(
      new URL(target.json.mock.calls[0][0], 'https://example.test').searchParams.has('$top'),
    ).toBe(false)
    target.json.mockResolvedValueOnce({
      value: [
        {
          id: 'm',
          body: { contentType: 'html', content: '<p>Text &amp; more</p><script>bad()</script>' },
          from: { user: { displayName: 'User' } },
        },
      ],
    })
    expect(
      await execute(
        'teams',
        'teams.messages',
        { teamId: 't', channelId: '19:channel@thread', replyToId: 'parent/id' },
        target,
      ),
    ).toMatchObject({
      untrusted: true,
      messages: [{ id: 'm', body: 'Text & more\n', from: { name: 'User' } }],
    })
    expect(target.json.mock.calls.at(-1)?.[0]).toContain(
      '/teams/t/channels/19%3Achannel%40thread/messages/parent%2Fid/replies?',
    )
  })

  it('escapes chat text and channel replies instead of accepting executable HTML or mentions', async () => {
    const target = transport()
    target.json.mockResolvedValue({ id: 'sent', createdDateTime: '2026-12-12T01:00:00Z' })
    await execute(
      'teams',
      'teams.send',
      { chatId: '19:chat@thread', body: '<at id="0">Everyone</at> & <script>bad()</script>\nNext' },
      target,
    )
    expect(target.json.mock.calls[0][0]).toBe('/chats/19%3Achat%40thread/messages')
    expect(submitted(target)).toEqual({
      body: {
        contentType: 'html',
        content:
          '&lt;at id=&quot;0&quot;&gt;Everyone&lt;/at&gt; &amp; &lt;script&gt;bad()&lt;/script&gt;<br>Next',
      },
    })
    await execute(
      'teams',
      'teams.send',
      { teamId: 't', channelId: 'c', replyToId: 'm/?', body: 'Reply' },
      target,
    )
    expect(target.json.mock.calls.at(-1)?.[0]).toBe('/teams/t/channels/c/messages/m%2F%3F/replies')
    expect(target.json.mock.calls.at(-1)?.[1]?.method).toBe('POST')
  })

  it('rejects ambiguous destinations, unsupported chat replies, and excessive payloads before sending', async () => {
    const target = transport()
    for (const destination of [
      { chatId: 'chat', teamId: 'team', channelId: 'channel' },
      { teamId: 'team' },
      { chatId: 'chat', replyToId: 'message' },
    ])
      await expect(
        execute('teams', 'teams.send', { ...destination, body: 'Hello' }, target),
      ).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(
      execute('teams', 'teams.send', { chatId: 'chat', body: '<'.repeat(8000) }, target),
    ).rejects.toMatchObject({ code: 'too-large' })
    expect(target.json).not.toHaveBeenCalled()
  })

  it('returns an actionable organizational-account permission error without upstream content', async () => {
    const target = transport()
    target.json.mockRejectedValue(
      new ConnectionError('permission-denied', 'private upstream details'),
    )
    await expect(execute('teams', 'teams.chats', {}, target)).rejects.toThrow(
      /work or school account/,
    )
    await expect(execute('teams', 'teams.chats', {}, target)).rejects.not.toThrow(
      /private upstream details/,
    )
  })
})

describe('provider dispatch and cancellation', () => {
  it('rejects unsupported operations, path traversal and unknown fields without network requests', async () => {
    const target = transport()
    await expect(execute('gmail', 'teams.send', {}, target)).rejects.toMatchObject({
      code: 'unsupported',
    })
    await expect(
      execute('onedrive', 'drive.read', { fileId: '../me/messages' }, target),
    ).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(
      execute('outlook', 'mail.read', { messageId: 'm', url: 'https://evil.example' }, target),
    ).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(
      execute('google-drive', 'drive.upload', { name: '../../outside.txt', content: 'x' }, target),
    ).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(
      execute(
        'google-drive',
        'drive.upload',
        { name: 'large.txt', content: 'x'.repeat(PROVIDER_LIMITS.uploadBytes + 1) },
        target,
      ),
    ).rejects.toMatchObject({ code: 'too-large' })
    expect(target.json).not.toHaveBeenCalled()
    expect(target.binary).not.toHaveBeenCalled()
  })

  it('does not start a request after cancellation and discards reads cancelled in flight', async () => {
    const target = transport()
    const controller = new AbortController()
    controller.abort()
    await expect(
      execute('teams', 'teams.chats', {}, target, controller.signal),
    ).rejects.toMatchObject({ code: 'cancelled' })
    expect(target.json).not.toHaveBeenCalled()
    const second = new AbortController()
    target.json.mockImplementation(async () => {
      second.abort()
      return { value: [] }
    })
    await expect(execute('teams', 'teams.chats', {}, target, second.signal)).rejects.toMatchObject({
      code: 'cancelled',
    })
    expect(target.json).toHaveBeenCalledTimes(1)
  })
})
