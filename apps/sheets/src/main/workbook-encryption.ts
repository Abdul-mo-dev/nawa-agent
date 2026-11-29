// Modified for Nawa: encrypted workbook sessions, transactional password intents and safe saves.
import officeCrypto from 'officecrypto-tool'
import * as CFB from 'cfb'
import { XMLParser, XMLValidator } from 'fast-xml-parser'
import { readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { atomicWriteFile } from './atomic-write'
import { createWorkbookScratchDirectory, cleanupWorkbookScratchDirectory } from './temp-files'

export const MAX_ENCRYPTED_WORKBOOK_BYTES = 128 * 1024 * 1024
const CFB_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
export function isCompoundWorkbook(bytes: Buffer): boolean {
  return bytes.length >= 8 && bytes.subarray(0, 8).equals(CFB_MAGIC)
}
export function isEncryptedWorkbook(bytes: Buffer): boolean {
  return isCompoundWorkbook(bytes) && bytes.includes(Buffer.from('EncryptedPackage', 'utf16le'))
}
export class WorkbookDecryptError extends Error {
  constructor(readonly reason: 'wrong-password' | 'unsupported') {
    super(
      reason === 'wrong-password'
        ? 'Incorrect workbook password.'
        : 'Unsupported or damaged encrypted workbook.',
    )
  }
}
export class WorkbookEncryptionLimitError extends Error {
  constructor() {
    super('Workbook is too large for password encryption (128 MiB limit).')
  }
}
/** Bound file-controlled work before the crypto library derives keys or parses the full XML descriptor. */
function validateEncryptionEnvelope(bytes: Buffer): void {
  const container = CFB.read(bytes, { type: 'buffer' })
  const infoEntry = CFB.find(container, '/EncryptionInfo')
  const packageEntry = CFB.find(container, '/EncryptedPackage')
  if (!infoEntry || !packageEntry) throw new WorkbookDecryptError('unsupported')
  const info = Buffer.from(infoEntry.content)
  const encryptedPackage = Buffer.from(packageEntry.content)
  if (info.length < 8 || info.length > 64 * 1024 || encryptedPackage.length < 8)
    throw new WorkbookDecryptError('unsupported')
  const declaredSize = encryptedPackage.readBigUInt64LE(0)
  if (
    declaredSize === 0n ||
    declaredSize > BigInt(MAX_ENCRYPTED_WORKBOOK_BYTES) ||
    declaredSize > BigInt(encryptedPackage.length - 8)
  )
    throw new WorkbookDecryptError('unsupported')
  const major = info.readUInt16LE(0)
  const minor = info.readUInt16LE(2)
  if (![2, 3, 4].includes(major)) throw new WorkbookDecryptError('unsupported')
  if (minor === 2) {
    if (info.length < 32 || ![128, 192, 256].includes(info.readUInt32LE(28)))
      throw new WorkbookDecryptError('unsupported')
    return // Standard encryption uses a fixed 50,000-iteration derivation.
  }
  if (major !== 4 || minor !== 4) throw new WorkbookDecryptError('unsupported')
  const xml = info.subarray(8).toString('utf8')
  if (/<!DOCTYPE|<!ENTITY/i.test(xml) || XMLValidator.validate(xml) !== true)
    throw new WorkbookDecryptError('unsupported')
  const parsed = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    removeNSPrefix: true,
  }).parse(xml)
  const encryption = parsed?.encryption
  const key = encryption?.keyEncryptors?.keyEncryptor?.encryptedKey
  const data = encryption?.keyData
  const spinCount = Number(key?.spinCount)
  if (!Number.isSafeInteger(spinCount) || spinCount < 0 || spinCount > 1_000_000)
    throw new WorkbookDecryptError('unsupported')
  for (const node of [key, data]) {
    if (
      !node ||
      Array.isArray(node) ||
      node.cipherAlgorithm !== 'AES' ||
      node.cipherChaining !== 'ChainingModeCBC' ||
      ![128, 192, 256].includes(Number(node.keyBits)) ||
      Number(node.blockSize) !== 16 ||
      !['SHA1', 'SHA256', 'SHA384', 'SHA512'].includes(node.hashAlgorithm) ||
      typeof node.saltValue !== 'string' ||
      node.saltValue.length > 128
    )
      throw new WorkbookDecryptError('unsupported')
  }
}

export async function decryptWorkbook(bytes: Buffer, password: string): Promise<Buffer> {
  if (bytes.length > MAX_ENCRYPTED_WORKBOOK_BYTES || !isEncryptedWorkbook(bytes))
    throw new WorkbookDecryptError('unsupported')
  try {
    validateEncryptionEnvelope(bytes)
    const plain = await officeCrypto.decrypt(bytes, { password })
    if (
      plain.length > MAX_ENCRYPTED_WORKBOOK_BYTES ||
      !plain.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4]))
    )
      throw new WorkbookDecryptError('unsupported')
    return plain
  } catch (error) {
    // Do not relay library diagnostics (or password values) across IPC/logs.
    throw new WorkbookDecryptError(
      String((error as Error)?.message).includes('password is incorrect')
        ? 'wrong-password'
        : 'unsupported',
    )
  }
}
export function encryptWorkbook(bytes: Buffer, password: string): Buffer {
  if (bytes.length > MAX_ENCRYPTED_WORKBOOK_BYTES) throw new WorkbookEncryptionLimitError()
  if (!password || password.length > 255) throw new Error('Invalid workbook password.')
  return Buffer.from(officeCrypto.encrypt(bytes, { password }))
}

export interface WorkbookPasswordSnapshot {
  readonly password: string | null
  readonly revision: number
}
/** Main-process only. Shared across a save's session swap; never serialized to the renderer. */
export class WorkbookEncryptionState {
  private desiredPassword: string | null
  private revision = 0
  constructor(private diskPassword: string | null = null) {
    this.desiredPassword = diskPassword
  }
  get protected(): boolean {
    return this.diskPassword !== null
  }
  get pending(): boolean {
    return this.desiredPassword !== this.diskPassword
  }
  setPassword(password: string | null): void {
    if (password !== null && (!password || password.length > 255))
      throw new Error('Invalid workbook password.')
    this.revision += 1
    this.desiredPassword = password
  }
  capture(): WorkbookPasswordSnapshot {
    return { password: this.desiredPassword, revision: this.revision }
  }
  /** Keep the existing disk key until removal/rotation actually saves; newly protected work also recovers encrypted. */
  recoveryPassword(): string | null {
    return this.diskPassword ?? this.desiredPassword
  }
  commit(saved: WorkbookPasswordSnapshot): void {
    this.diskPassword = saved.password
    if (this.revision === saved.revision) this.desiredPassword = saved.password
  }
}

/** The normal OOXML patcher writes an owned temporary file, then only the encrypted envelope reaches the target. */
export async function writeWithWorkbookPassword<T>(
  target: string,
  password: string | null,
  writePlain: (path: string) => Promise<T>,
): Promise<T> {
  if (password === null) return writePlain(target)
  const directory = await createWorkbookScratchDirectory(tmpdir())
  try {
    const temporary = join(directory, basename(target))
    const result = await writePlain(temporary)
    if ((await stat(temporary)).size > MAX_ENCRYPTED_WORKBOOK_BYTES)
      throw new WorkbookEncryptionLimitError()
    await atomicWriteFile(target, encryptWorkbook(await readFile(temporary), password))
    return result
  } finally {
    await cleanupWorkbookScratchDirectory(tmpdir(), directory)
  }
}
