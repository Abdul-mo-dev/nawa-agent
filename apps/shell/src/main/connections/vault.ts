import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  chmodSync,
  unlinkSync,
  lstatSync,
} from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { ConnectionData } from './types'

export interface ConnectionCipher {
  available(): boolean
  encrypt(value: string): Buffer
  decrypt(value: Buffer): string
}
const EMPTY: ConnectionData = { version: 1, clients: {}, connections: [] }

/** A single encrypted, atomic file. Corrupt/locked storage is never replaced with an empty vault. */
export class ConnectionVault {
  constructor(
    readonly path: string,
    readonly cipher: ConnectionCipher,
  ) {}

  read(): ConnectionData {
    if (!existsSync(this.path)) return structuredClone(EMPTY)
    this.assertAvailable()
    try {
      const info = lstatSync(this.path)
      if (
        !info.isFile() ||
        info.isSymbolicLink() ||
        info.nlink !== 1 ||
        info.size > 2 * 1024 * 1024
      )
        throw new Error('invalid')
      const value = JSON.parse(this.cipher.decrypt(readFileSync(this.path))) as ConnectionData
      if (
        value.version !== 1 ||
        !value.clients ||
        typeof value.clients !== 'object' ||
        !Array.isArray(value.connections) ||
        value.connections.length > 32
      )
        throw new Error('invalid')
      for (const item of value.connections) {
        if (
          !item.account?.id ||
          !['google', 'microsoft'].includes(item.account.provider) ||
          !Array.isArray(item.account.services) ||
          !Array.isArray(item.scopes) ||
          typeof item.accessToken !== 'string' ||
          typeof item.expiresAt !== 'number' ||
          !item.client?.clientId
        )
          throw new Error('invalid')
      }
      return value
    } catch {
      throw new Error(
        'Connected account storage cannot be unlocked or is damaged. Restore the original OS account/keyring and try again.',
      )
    }
  }

  write(value: ConnectionData): void {
    this.assertAvailable()
    // Prevent a successful write from silently masking a pre-existing decryption failure.
    if (existsSync(this.path)) this.read()
    const encoded = this.cipher.encrypt(JSON.stringify(value))
    if (encoded.length > 2 * 1024 * 1024) throw new Error('Connected account storage is full.')
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 })
    const temporary = this.path + '.' + randomUUID() + '.tmp'
    try {
      writeFileSync(temporary, encoded, { mode: 0o600, flag: 'wx' })
      renameSync(temporary, this.path)
      if (process.platform !== 'win32') chmodSync(this.path, 0o600)
    } catch {
      throw new Error(
        'Connected accounts could not be saved. Check access to the Nawa data directory.',
      )
    } finally {
      try {
        unlinkSync(temporary)
      } catch {
        /* Already renamed or not created. */
      }
    }
  }

  assertAvailable(): void {
    if (!this.cipher.available())
      throw new Error(
        'OS secure storage is unavailable. Unlock or enable the system keyring before connecting an account.',
      )
  }
}
