import { createHash } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { lstat, mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, posix } from 'node:path'
import JSZip from 'jszip'
import {
  parseCheckedXml,
  XmlCheckLimitError,
  type CheckedXmlElement,
} from '@nawa/file-parse/validated-xml'
import { assertZipInflatesWithinLimits } from '@nawa/zip-gate'
import type { ChatArtifactCheck, ChatArtifactReceipt } from '../../shared/chat-artifacts'
import { authorizedArtifact } from '../chat-artifacts'
import { authorizePath } from '../directory-actions/file-safety'
import type { CliRunner } from '../mcp/cli-runner'
import {
  checkMessage,
  officeCheckReport,
  SLIDE_AUDIT_LIMITATION,
} from '../tools/office-check-report'
export { checkMessage } from '../tools/office-check-report'

export const MAX_OUTPUT_BYTES = 64 * 1024 * 1024
export const MAX_FORMAT_CHECK_BYTES = 16 * 1024 * 1024
export class OutputCheckLimitError extends Error {}

export function artifactSourceStamp(info: Stats): string {
  return JSON.stringify([info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs])
}

export interface ArtifactSnapshot {
  fingerprint: string
  sourceStamp: string
  bytes?: Buffer
}

/** One bounded handle provides the fingerprint and the bytes passed to a checker. */
export async function readArtifactSnapshot(
  cwd: string,
  reference: string,
  includeBytes = false,
  signal?: AbortSignal,
): Promise<ArtifactSnapshot> {
  signal?.throwIfAborted()
  const path = await authorizedArtifact({ base: cwd, roots: [cwd] }, reference)
  signal?.throwIfAborted()
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  const handle = await open(path, flags)
  try {
    signal?.throwIfAborted()
    const before = await handle.stat()
    signal?.throwIfAborted()
    if (!before.isFile() || before.nlink !== 1) throw new Error('Select a regular local file.')
    if (before.size > MAX_OUTPUT_BYTES)
      throw new OutputCheckLimitError('File exceeds the 64 MiB checking limit.')
    const sourceStamp = artifactSourceStamp(before)
    const hash = createHash('sha256')
    const bytes =
      includeBytes && before.size <= MAX_FORMAT_CHECK_BYTES ? Buffer.alloc(before.size) : undefined
    const block = Buffer.alloc(Math.min(256 * 1024, Math.max(before.size, 1)))
    let offset = 0
    while (offset < before.size) {
      const { bytesRead } = await handle.read(
        block,
        0,
        Math.min(block.length, before.size - offset),
        offset,
      )
      signal?.throwIfAborted()
      if (!bytesRead) throw new Error('The file changed while it was being checked.')
      const chunk = block.subarray(0, bytesRead)
      hash.update(chunk)
      bytes?.set(chunk, offset)
      offset += bytesRead
    }
    await authorizePath([cwd], path)
    signal?.throwIfAborted()
    const [after, current] = await Promise.all([handle.stat(), lstat(path)])
    signal?.throwIfAborted()
    if (artifactSourceStamp(after) !== sourceStamp || artifactSourceStamp(current) !== sourceStamp)
      throw new Error('The file changed while it was being checked.')
    return { fingerprint: hash.digest('hex'), sourceStamp, ...(bytes ? { bytes } : {}) }
  } finally {
    await handle.close()
  }
}

export function artifactFormat(
  reference: string,
): Exclude<ChatArtifactCheck['kind'], 'readable'> | undefined {
  const extension = extname(reference).slice(1).toLowerCase()
  return ['json', 'docx', 'xlsx', 'pptx'].includes(extension)
    ? (extension as Exclude<ChatArtifactCheck['kind'], 'readable'>)
    : undefined
}

export async function observeAgentOutput(
  cwd: string,
  receipt: ChatArtifactReceipt,
): Promise<ChatArtifactReceipt> {
  const checkedAt = Date.now()
  try {
    const { fingerprint, sourceStamp } = await readArtifactSnapshot(cwd, receipt.reference)
    const format = artifactFormat(receipt.reference)
    return {
      ...receipt,
      fingerprint,
      sourceStamp,
      checks: [
        { kind: 'readable', status: 'passed', checkedAt, fingerprint },
        ...(format ? [{ kind: format, status: 'not-checked' as const, checkedAt }] : []),
      ],
    }
  } catch (error) {
    return {
      ...receipt,
      checks: [
        { kind: 'readable', status: 'not-checked', checkedAt, details: [checkMessage(error)] },
      ],
    }
  }
}

export interface ArtifactCheckOptions {
  cli?: CliRunner
  signal?: AbortSignal
}

const PACKAGE_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const CONTENT_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types'
const OFFICE_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const SPREADSHEET = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const PRESENTATION = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const XMLNS = 'http://www.w3.org/2000/xmlns/'
const MAX_CHECKED_SHEETS = 256

class UnsupportedOfficeCheckError extends Error {}

function xmlChildren(node: CheckedXmlElement, local: string, namespace: string) {
  return node.children.filter((child) => child.local === local && child.namespace === namespace)
}

function xmlAttribute(node: CheckedXmlElement, local: string, namespace = '') {
  return node.attributes.find(
    (attribute) => attribute.local === local && attribute.namespace === namespace,
  )?.value
}

function requireXmlRoot(root: CheckedXmlElement, local: string, namespace: string, part: string) {
  if (root.namespace.startsWith('http://purl.oclc.org/ooxml/'))
    throw new UnsupportedOfficeCheckError('Strict OOXML is not supported by the bundled checker.')
  if (root.local !== local || root.namespace !== namespace)
    throw new Error(`${part} does not have the expected ${local} root element.`)
}

async function checkedXmlPart(zip: JSZip, part: string) {
  const file = zip.file(part)
  if (!file) throw new Error(`The package is missing ${part}.`)
  const bytes = await file.async('uint8array')
  // The existing CLI reads UTF-8. Do not mislabel otherwise valid UTF-16 parts.
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
    throw new UnsupportedOfficeCheckError('The bundled checker does not support UTF-16 XML parts.')
  let source: string
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error(`${part} is not valid UTF-8 XML.`)
  }
  return parseCheckedXml(source, part)
}

function relationshipTarget(sourcePart: string, target: string): string {
  if (
    !target ||
    /[\\?#\s\p{Cc}]/u.test(target) ||
    target.startsWith('//') ||
    /^[a-z][a-z0-9+.-]*:/i.test(target)
  )
    throw new Error('An Office relationship has an invalid internal target.')
  let decoded: string
  try {
    decoded = decodeURIComponent(target)
  } catch {
    throw new Error('An Office relationship has an invalid internal target.')
  }
  if (
    /[\\?#\p{Cc}]/u.test(decoded) ||
    decoded.startsWith('//') ||
    /^[a-z][a-z0-9+.-]*:/i.test(decoded)
  )
    throw new Error('An Office relationship has an invalid internal target.')
  const path = posix.normalize(
    decoded.startsWith('/') ? decoded.slice(1) : posix.join(posix.dirname(sourcePart), decoded),
  )
  if (path === '..' || path.startsWith('../') || path === '.' || path.startsWith('/'))
    throw new Error('An Office relationship escapes the package.')
  return path
}

function xmlRelationships(root: CheckedXmlElement, part: string) {
  requireXmlRoot(root, 'Relationships', PACKAGE_RELS, part)
  const relationships = new Map<string, CheckedXmlElement>()
  for (const relation of xmlChildren(root, 'Relationship', PACKAGE_RELS)) {
    const id = xmlAttribute(relation, 'Id')
    if (
      !id ||
      relationships.has(id) ||
      !xmlAttribute(relation, 'Type') ||
      !xmlAttribute(relation, 'Target')
    )
      throw new Error(`${part} contains an incomplete or duplicate relationship.`)
    relationships.set(id, relation)
  }
  return relationships
}

/** Admission is stricter than the CLI's regex reader; unsupported syntax must never become a zero-issue pass. */
function requireCheckerSyntax(
  root: CheckedXmlElement,
  namespace: string,
  prefix: string,
  part: string,
) {
  const pending = [root]
  while (pending.length) {
    const element = pending.pop()!
    for (const child of element.children) pending.push(child)
    if (element.namespace !== namespace) continue
    if (element.name !== `${prefix}${element.local}`)
      throw new UnsupportedOfficeCheckError(
        `${part} uses namespace prefixes the bundled checker cannot fully read.`,
      )
    for (const attribute of element.attributes) {
      if (attribute.namespace === XMLNS) continue
      if (!attribute.source.trimStart().startsWith(`${attribute.name}="`))
        throw new UnsupportedOfficeCheckError(
          `${part} uses attribute syntax the bundled checker cannot fully read.`,
        )
    }
  }
}

async function admitOfficePackage(zip: JSZip, kind: 'docx' | 'xlsx' | 'pptx') {
  const contentTypes = await checkedXmlPart(zip, '[Content_Types].xml')
  requireXmlRoot(contentTypes, 'Types', CONTENT_TYPES, '[Content_Types].xml')
  const main = {
    docx: 'word/document.xml',
    xlsx: 'xl/workbook.xml',
    pptx: 'ppt/presentation.xml',
  }[kind]
  const contentTypeOf = (part: string) => {
    const overrides = xmlChildren(contentTypes, 'Override', CONTENT_TYPES).filter(
      (node) => xmlAttribute(node, 'PartName') === `/${part}`,
    )
    if (overrides.length > 1)
      throw new Error('The package contains duplicate content type declarations.')
    if (overrides.length) return xmlAttribute(overrides[0]!, 'ContentType')
    const extension = posix.extname(part).slice(1)
    const defaults = xmlChildren(contentTypes, 'Default', CONTENT_TYPES).filter(
      (node) => xmlAttribute(node, 'Extension') === extension,
    )
    if (defaults.length > 1)
      throw new Error('The package contains duplicate content type declarations.')
    return defaults.length ? xmlAttribute(defaults[0]!, 'ContentType') : undefined
  }
  const mainType = `application/vnd.openxmlformats-officedocument.${
    {
      docx: 'wordprocessingml.document',
      xlsx: 'spreadsheetml.sheet',
      pptx: 'presentationml.presentation',
    }[kind]
  }.main+xml`
  if (contentTypeOf(main) !== mainType)
    throw new Error(`The package has no valid content type for ${main}.`)
  const packageRelationships = xmlRelationships(
    await checkedXmlPart(zip, '_rels/.rels'),
    '_rels/.rels',
  )
  const officeLinks = [...packageRelationships.values()].filter(
    (relation) => xmlAttribute(relation, 'Type') === `${OFFICE_RELS}/officeDocument`,
  )
  if (
    officeLinks.length !== 1 ||
    xmlAttribute(officeLinks[0]!, 'TargetMode') === 'External' ||
    relationshipTarget('', xmlAttribute(officeLinks[0]!, 'Target')!) !== main
  )
    throw new Error('The package does not identify the expected main Office document.')
  const document = await checkedXmlPart(zip, main)
  if (kind === 'docx') {
    requireXmlRoot(document, 'document', WORD, main)
    if (xmlChildren(document, 'body', WORD).length !== 1)
      throw new Error('The Word document must contain exactly one body element.')
    requireCheckerSyntax(document, WORD, 'w:', main)
    return
  }
  if (kind === 'pptx') {
    requireXmlRoot(document, 'presentation', PRESENTATION, main)
    const containers = xmlChildren(document, 'sldIdLst', PRESENTATION)
    const slides = containers.length === 1 ? xmlChildren(containers[0]!, 'sldId', PRESENTATION) : []
    if (!slides.length) throw new Error('The presentation has no readable slides.')
    if (slides.length > 256)
      throw new OutputCheckLimitError('The presentation exceeds the 256-slide checking limit.')
    const relsPart = 'ppt/_rels/presentation.xml.rels'
    const relationships = xmlRelationships(await checkedXmlPart(zip, relsPart), relsPart)
    const seen = new Set<string>()
    const targets = new Set<string>()
    for (const slide of slides) {
      const id = xmlAttribute(slide, 'id', OFFICE_RELS)
      const relation = id ? relationships.get(id) : undefined
      if (!id || seen.has(id) || !relation)
        throw new Error('A presentation slide has a missing or duplicate relationship.')
      seen.add(id)
      if (
        xmlAttribute(relation, 'TargetMode') &&
        xmlAttribute(relation, 'TargetMode') !== 'Internal'
      )
        throw new Error('A presentation slide must have an internal relationship.')
      if (xmlAttribute(relation, 'Type') !== `${OFFICE_RELS}/slide`)
        throw new Error('A presentation relationship does not identify a slide.')
      const part = relationshipTarget(main, xmlAttribute(relation, 'Target')!)
      if (targets.has(part)) throw new Error('Multiple presentation slides point to the same part.')
      targets.add(part)
      if (
        contentTypeOf(part) !==
        'application/vnd.openxmlformats-officedocument.presentationml.slide+xml'
      )
        throw new Error(`The package has no valid slide content type for ${part}.`)
      const root = await checkedXmlPart(zip, part)
      requireXmlRoot(root, 'sld', PRESENTATION, part)
      const content = xmlChildren(root, 'cSld', PRESENTATION)
      if (content.length !== 1 || xmlChildren(content[0]!, 'spTree', PRESENTATION).length !== 1)
        throw new Error(`${part} must contain exactly one slide shape tree.`)
    }
    return slides.length
  }
  requireXmlRoot(document, 'workbook', SPREADSHEET, main)
  const containers = xmlChildren(document, 'sheets', SPREADSHEET)
  const sheets = containers.length === 1 ? xmlChildren(containers[0]!, 'sheet', SPREADSHEET) : []
  if (!sheets.length) throw new Error('The workbook has no readable worksheet.')
  if (sheets.length > MAX_CHECKED_SHEETS)
    throw new OutputCheckLimitError(
      `The workbook exceeds the ${MAX_CHECKED_SHEETS}-worksheet checking limit.`,
    )
  const relsPart = 'xl/_rels/workbook.xml.rels'
  const relsRoot = await checkedXmlPart(zip, relsPart)
  const relationships = xmlRelationships(relsRoot, relsPart)
  const seen = new Set<string>()
  const names = new Set<string>()
  const targets = new Set<string>()
  for (const sheet of sheets) {
    const id = xmlAttribute(sheet, 'id', OFFICE_RELS)
    const name = xmlAttribute(sheet, 'name')
    const relation = id ? relationships.get(id) : undefined
    if (!id || !name || seen.has(id) || names.has(name.toLowerCase()) || !relation)
      throw new Error('A workbook worksheet has a missing or duplicate name or relationship.')
    seen.add(id)
    names.add(name.toLowerCase())
    if (xmlAttribute(relation, 'TargetMode') && xmlAttribute(relation, 'TargetMode') !== 'Internal')
      throw new Error('A workbook worksheet must have an internal relationship.')
    if (xmlAttribute(relation, 'Type') !== `${OFFICE_RELS}/worksheet`)
      throw new UnsupportedOfficeCheckError(
        'The workbook contains a sheet type the bundled checker cannot fully check.',
      )
    const target = xmlAttribute(relation, 'Target')!
    const part = relationshipTarget(main, target)
    if (targets.has(part)) throw new Error('Multiple workbook worksheets point to the same part.')
    targets.add(part)
    if (
      contentTypeOf(part) !==
      'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'
    )
      throw new Error(`The package has no valid worksheet content type for ${part}.`)
    const worksheet = await checkedXmlPart(zip, part)
    requireXmlRoot(worksheet, 'worksheet', SPREADSHEET, part)
    if (xmlChildren(worksheet, 'sheetData', SPREADSHEET).length !== 1)
      throw new Error(`${part} must contain exactly one sheetData element.`)
    requireCheckerSyntax(worksheet, SPREADSHEET, '', part)
    // checkWorkbook uses direct target concatenation, without URI normalization.
    if (
      (target.startsWith('/') ? target.slice(1) : `xl/${target}`) !== part ||
      !relation.selfClosing
    )
      throw new UnsupportedOfficeCheckError(
        'A workbook relationship uses syntax the bundled checker cannot fully read.',
      )
  }
  requireCheckerSyntax(document, SPREADSHEET, '', main)
  requireCheckerSyntax(relsRoot, PACKAGE_RELS, '', relsPart)
}

/** Existing Office check commands run in a child process against a private byte-for-byte snapshot. */
export async function checkArtifactFormat(
  reference: string,
  snapshot: ArtifactSnapshot,
  options: ArtifactCheckOptions,
): Promise<ChatArtifactCheck | undefined> {
  options.signal?.throwIfAborted()
  const kind = artifactFormat(reference)
  if (!kind) return
  const check: ChatArtifactCheck = {
    kind,
    status: 'not-checked',
    checkedAt: Date.now(),
    fingerprint: snapshot.fingerprint,
  }
  if (!snapshot.bytes) {
    return { ...check, details: ['Format checks are limited to files of 16 MiB or less.'] }
  }
  if (kind === 'json') {
    try {
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(snapshot.bytes))
      return { ...check, status: 'passed' }
    } catch {
      return { ...check, status: 'failed', details: ['The file is not valid UTF-8 JSON.'] }
    }
  }
  let temporary: string | undefined
  try {
    // checkWorkbook uses JSZip. Gate actual inflated bytes before handing a
    // bounded snapshot to it, and reject packages missing the expected parts.
    await assertZipInflatesWithinLimits(snapshot.bytes, {
      maxParts: 2000,
      maxPartBytes: 8 * 1024 * 1024,
      maxTotalBytes: 32 * 1024 * 1024,
    })
    options.signal?.throwIfAborted()
    const zip = await JSZip.loadAsync(snapshot.bytes)
    options.signal?.throwIfAborted()
    const slideCount = await admitOfficePackage(zip, kind)
    options.signal?.throwIfAborted()
    if (!options.cli)
      return { ...check, details: ['The bundled Office checker is unavailable in this build.'] }
    temporary = await mkdtemp(join(tmpdir(), 'nawa-output-check-'))
    options.signal?.throwIfAborted()
    const path = join(temporary, `output.${kind}`)
    await writeFile(path, snapshot.bytes, { mode: 0o600, flag: 'wx', signal: options.signal })
    options.signal?.throwIfAborted()
    const command =
      kind === 'pptx' ? ['slides', 'audit'] : [kind === 'docx' ? 'docs' : 'sheet', 'check']
    const outcome = await options.cli.run([...command, path], {
      cwd: temporary,
      timeoutMs: 45_000,
      maxOutputBytes: 256 * 1024,
      signal: options.signal,
    })
    options.signal?.throwIfAborted()
    if (!outcome.ok || outcome.json?.status !== 'ok') {
      const message =
        outcome.json?.status === 'error'
          ? outcome.json.message
          : 'The Office checker could not complete. Retry the check.'
      return {
        ...check,
        status: outcome.json?.status === 'error' ? 'failed' : 'not-checked',
        details: [checkMessage(message).split(temporary).join('[check snapshot]')],
      }
    }
    const detail = outcome.json.detail
    const report = officeCheckReport(detail, kind === 'pptx')
    if ('error' in report) return { ...check, details: [report.error] }
    if (
      kind === 'pptx' &&
      (!Array.isArray(detail?.slides) ||
        detail.slides.length !== slideCount ||
        new Set(detail.slides.map((slide) => slide?.slide)).size !== slideCount ||
        !detail.slides.every(
          (slide) =>
            Number.isSafeInteger(slide?.slide) && slide.slide >= 0 && slide.slide < slideCount!,
        ))
    ) {
      return { ...check, details: ['The presentation audit did not cover every declared slide.'] }
    }
    return {
      ...check,
      status: report.passed ? 'passed' : 'failed',
      ...(kind === 'pptx'
        ? { details: [SLIDE_AUDIT_LIMITATION, ...report.issues] }
        : report.issues.length
          ? { details: report.issues }
          : {}),
    }
  } catch (error) {
    options.signal?.throwIfAborted()
    const message = checkMessage(error)
    return {
      ...check,
      status:
        error instanceof UnsupportedOfficeCheckError ||
        error instanceof OutputCheckLimitError ||
        error instanceof XmlCheckLimitError ||
        /limit|exceeds/i.test(message)
          ? 'not-checked'
          : 'failed',
      details: [message],
    }
  } finally {
    if (temporary) await rm(temporary, { recursive: true, force: true })
  }
}
