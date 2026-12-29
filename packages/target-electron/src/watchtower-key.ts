import { randomBytes } from 'crypto'
import { link, mkdir, readFile, rename, unlink, writeFile } from 'fs/promises'
import { dirname } from 'path'

/** The wrapping key could not be read. The stored file was left unchanged. */
export class WatchtowerKeyUnavailable extends Error {
  constructor() {
    super('unavailable')
    this.name = 'WatchtowerKeyUnavailable'
  }
}

export type SafeStorageLike = {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(sealed: Buffer): string
}

export type WatchtowerKeyStore = {
  existing(): Promise<string | null>
  getOrCreate(): Promise<string>
  replace(): Promise<string>
}

/**
 * Wrapping key sealed by `safeStorage` and stored at `file`.
 * `existing` never writes. Create uses a temporary file and `link`, so two
 * callers at once return the same key. A read or decrypt failure never
 * overwrites the file.
 */
export function createWatchtowerKeyStore(
  safeStorage: SafeStorageLike,
  file: string
): WatchtowerKeyStore {
  let creating: Promise<string> | null = null

  async function existing(): Promise<string | null> {
    let sealed: Buffer
    try {
      sealed = await readFile(file)
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return null
      throw new WatchtowerKeyUnavailable()
    }
    return decrypt(sealed)
  }

  async function getOrCreate(): Promise<string> {
    const found = await existing()
    if (found !== null) return found
    if (!creating) {
      creating = create().finally(() => {
        creating = null
      })
    }
    return creating
  }

  async function replace(): Promise<string> {
    const stamp = Math.floor(Date.now() / 1000)
    try {
      await rename(file, `${file}.old-${stamp}`)
    } catch (error) {
      if (!isErrno(error, 'ENOENT')) throw new WatchtowerKeyUnavailable()
    }
    return getOrCreate()
  }

  async function create(): Promise<string> {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('The OS keychain is not available')
    }
    const key = randomBytes(32).toString('base64')
    const sealed = safeStorage.encryptString(key)
    await mkdir(dirname(file), { recursive: true })
    const tmp = `${file}.${randomBytes(8).toString('hex')}.tmp`
    try {
      await writeFile(tmp, sealed, { mode: 0o600 })
      try {
        await link(tmp, file)
      } catch (error) {
        if (isErrno(error, 'EEXIST')) {
          const raced = await existing()
          if (raced === null) throw new WatchtowerKeyUnavailable()
          return raced
        }
        throw error
      }
      return key
    } finally {
      await unlink(tmp).catch(() => undefined)
    }
  }

  function decrypt(sealed: Buffer): string {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new WatchtowerKeyUnavailable()
    }
    let plain: string
    try {
      plain = safeStorage.decryptString(sealed)
    } catch {
      throw new WatchtowerKeyUnavailable()
    }
    if (!isWrappingKey(plain)) throw new WatchtowerKeyUnavailable()
    return plain
  }

  return { existing, getOrCreate, replace }
}

function isWrappingKey(value: string): boolean {
  try {
    return Buffer.from(value, 'base64').length === 32
  } catch {
    return false
  }
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === code
  )
}
