// Modified for Nawa: OOXML encryption interoperability, failed saves and concurrent password intents.
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import JSZip from 'jszip'
import * as CFB from 'cfb'
import officeCrypto from 'officecrypto-tool'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildEditFixture } from './fixture-builder'
import {
  decryptWorkbook,
  encryptWorkbook,
  isEncryptedWorkbook,
  WorkbookEncryptionState,
  writeWithWorkbookPassword,
} from '../src/main/workbook-encryption'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})
async function target() {
  const root = await mkdtemp(join(tmpdir(), 'nawa-encryption-test-'))
  roots.push(root)
  return join(root, 'book.xlsx')
}
describe('workbook encryption', () => {
  it('round-trips a workbook byte-exact with a Unicode password, preserving formulas and unknown parts', async () => {
    const plain = await buildEditFixture()
    const encrypted = encryptWorkbook(plain, 'S3cret!日本語عربي')
    expect(isEncryptedWorkbook(encrypted)).toBe(true)
    const decrypted = await decryptWorkbook(encrypted, 'S3cret!日本語عربي')
    expect(decrypted).toEqual(plain)
    const zip = await JSZip.loadAsync(decrypted)
    expect(await zip.file('xl/worksheets/sheet1.xml')!.async('string')).toContain('SUM(C1:C2)')
    expect(await zip.file('customXml/item1.xml')!.async('string')).toContain('must-survive')
  })
  it('distinguishes a wrong password from an unsupported/damaged envelope without echoing secrets', async () => {
    const encrypted = encryptWorkbook(await buildEditFixture(), 'correct-secret')
    await expect(decryptWorkbook(encrypted, 'incorrect-secret')).rejects.toMatchObject({
      reason: 'wrong-password',
      message: 'Incorrect workbook password.',
    })
    await expect(decryptWorkbook(Buffer.from('invalid'), 'secret')).rejects.toMatchObject({
      reason: 'unsupported',
    })
  })
  // Reuse the independently produced Office OOXML envelopes already vendored for Docs.
  // The encryption container is shared by Word and Excel; workbook structure is validated by the native engine separately.
  it.each(['standard', 'agile'])(
    'decrypts a real Microsoft Office %s envelope byte-exact',
    async (scheme) => {
      const fixture = (name: string) =>
        readFileSync(join(__dirname, '../../docs/tests/encrypted-fixtures', name))
      const plain = await decryptWorkbook(
        fixture(`office-${scheme}-password.docx`),
        'Password1234_',
      )
      expect(plain).toEqual(fixture(`office-${scheme}-plain.docx`))
    },
  )
  it('writes only encrypted bytes to the destination and cleans its plain working copy', async () => {
    const path = await target()
    const plain = await buildEditFixture()
    let scratch = ''
    const result = await writeWithWorkbookPassword(path, 'pw', async (output) => {
      scratch = output
      expect(output).not.toBe(path)
      await writeFile(output, plain)
      return { touchedEntries: ['xl/worksheets/sheet1.xml'] }
    })
    expect(result.touchedEntries).toEqual(['xl/worksheets/sheet1.xml'])
    expect(await decryptWorkbook(await readFile(path), 'pw')).toEqual(plain)
    expect(existsSync(dirname(scratch))).toBe(false)
  })
  it('keeps the old encrypted file and pending password on a failed patch', async () => {
    const path = await target()
    const original = encryptWorkbook(await buildEditFixture(), 'old')
    await writeFile(path, original)
    const state = new WorkbookEncryptionState('old')
    state.setPassword('new')
    let scratch = ''
    await expect(
      writeWithWorkbookPassword(path, state.capture().password, async (output) => {
        scratch = output
        await writeFile(output, 'partially written OOXML')
        throw new Error('disk full')
      }),
    ).rejects.toThrow('disk full')
    expect(await readFile(path)).toEqual(original)
    expect(existsSync(dirname(scratch))).toBe(false)
    expect(state.capture().password).toBe('new')
    expect(state.recoveryPassword()).toBe('old')
    expect(state.pending).toBe(true)
  })
  it('keeps the target intact and removes plaintext when the atomic destination write fails', async () => {
    const path = await target()
    const blocked = join(path, 'cannot-write.xlsx')
    await writeFile(path, 'parent is a file')
    let scratch = ''
    await expect(
      writeWithWorkbookPassword(blocked, 'pw', async (output) => {
        scratch = output
        await writeFile(output, await buildEditFixture())
      }),
    ).rejects.toThrow()
    expect(await readFile(path, 'utf8')).toBe('parent is a file')
    expect(existsSync(dirname(scratch))).toBe(false)
  })
})
describe('password changes and recovery', () => {
  it('protects newly encrypted recovery, and retains the old recovery key until rotation/removal saves', () => {
    const state = new WorkbookEncryptionState()
    state.setPassword('old')
    expect(state.recoveryPassword()).toBe('old')
    state.commit(state.capture())
    expect(state.pending).toBe(false)
    state.setPassword('new')
    expect(state.recoveryPassword()).toBe('old')
    state.setPassword(null)
    expect(state.recoveryPassword()).toBe('old')
    expect(state.protected).toBe(true)
    state.commit(state.capture())
    expect(state.protected).toBe(false)
    expect(state.recoveryPassword()).toBeNull()
  })
  it.each(['newer', 'old', null])(
    'preserves a newer intent %s while an older save commits',
    (newer) => {
      const state = new WorkbookEncryptionState('old')
      state.setPassword('saving')
      const captured = state.capture()
      state.setPassword(newer)
      state.commit(captured)
      expect(state.capture().password).toBe(newer)
      expect(state.pending).toBe(true)
      expect(state.recoveryPassword()).toBe('saving')
    },
  )
  it('validates password bounds without losing a valid intent', () => {
    const state = new WorkbookEncryptionState()
    state.setPassword('valid')
    expect(() => state.setPassword('')).toThrow()
    expect(() => state.setPassword('x'.repeat(256))).toThrow()
    expect(state.capture().password).toBe('valid')
  })
})

describe('encryption descriptor resource limits', () => {
  it.each(['spinCount="999999999"', 'keyBits="999999999"'])(
    'rejects excessive %s before calling the crypto derivation',
    async (replacement) => {
      const bytes = encryptWorkbook(await buildEditFixture(), 'pw')
      const container = CFB.read(bytes, { type: 'buffer' })
      const entry = CFB.find(container, '/EncryptionInfo')!
      const info = Buffer.from(entry.content)
      const key = replacement.split('=')[0]!
      const xml = info
        .subarray(8)
        .toString('utf8')
        .replace(new RegExp(`${key}="[0-9]+"`, 'g'), replacement)
      const altered = Buffer.concat([info.subarray(0, 8), Buffer.from(xml)])
      CFB.utils.cfb_add(container, 'EncryptionInfo', altered)
      const malformed = Buffer.from(CFB.write(container, { type: 'buffer' }))
      const decrypt = vi
        .spyOn(officeCrypto, 'decrypt')
        .mockRejectedValue(new Error('must not derive keys'))
      try {
        await expect(decryptWorkbook(malformed, 'pw')).rejects.toMatchObject({
          reason: 'unsupported',
        })
        expect(decrypt).not.toHaveBeenCalled()
      } finally {
        decrypt.mockRestore()
      }
    },
  )
  it('rejects an oversized declared plaintext package before crypto work', async () => {
    const container = CFB.read(encryptWorkbook(await buildEditFixture(), 'pw'), { type: 'buffer' })
    const entry = CFB.find(container, '/EncryptedPackage')!
    const content = Buffer.from(entry.content)
    content.writeBigUInt64LE(129n * 1024n * 1024n)
    CFB.utils.cfb_add(container, 'EncryptedPackage', content)
    const decrypt = vi
      .spyOn(officeCrypto, 'decrypt')
      .mockRejectedValue(new Error('must not derive keys'))
    try {
      await expect(
        decryptWorkbook(Buffer.from(CFB.write(container, { type: 'buffer' })), 'pw'),
      ).rejects.toMatchObject({ reason: 'unsupported' })
      expect(decrypt).not.toHaveBeenCalled()
    } finally {
      decrypt.mockRestore()
    }
  })
})
