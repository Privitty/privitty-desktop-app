import { describe, it, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  createWatchtowerKeyStore,
  WatchtowerKeyUnavailable,
  type SafeStorageLike,
} from '../src/watchtower-key.js'

function fakeStorage(options?: {
  available?: boolean
  failDecrypt?: boolean
}): SafeStorageLike {
  return {
    isEncryptionAvailable: () => options?.available !== false,
    encryptString: (plain: string) => Buffer.from(`sealed:${plain}`, 'utf8'),
    decryptString: (sealed: Buffer) => {
      if (options?.failDecrypt) throw new Error('decrypt failed')
      const text = sealed.toString('utf8')
      if (!text.startsWith('sealed:')) throw new Error('corrupt')
      return text.slice('sealed:'.length)
    },
  }
}

describe('watchtower wrapping key', () => {
  let dir: string
  let file: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-wrap-'))
    file = join(dir, 'watchtower-wrapping.bin')
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('returns null when the file is missing and creates one on getOrCreate', async () => {
    const store = createWatchtowerKeyStore(fakeStorage(), file)
    expect(await store.existing()).to.equal(null)
    const created = await store.getOrCreate()
    expect(Buffer.from(created, 'base64')).to.have.length(32)
    expect(await store.existing()).to.equal(created)
    expect(await store.getOrCreate()).to.equal(created)
  })

  it('does not overwrite a corrupt file', async () => {
    await writeFile(file, Buffer.from('not-a-sealed-key'))
    const before = await readFile(file)
    const store = createWatchtowerKeyStore(fakeStorage(), file)
    try {
      await store.existing()
      expect.fail('existing should throw')
    } catch (error) {
      expect(error).to.be.instanceOf(WatchtowerKeyUnavailable)
    }
    try {
      await store.getOrCreate()
      expect.fail('getOrCreate should throw')
    } catch (error) {
      expect(error).to.be.instanceOf(WatchtowerKeyUnavailable)
    }
    expect(await readFile(file)).to.deep.equal(before)
  })

  it('does not overwrite when decrypt fails', async () => {
    const writer = createWatchtowerKeyStore(fakeStorage(), file)
    await writer.getOrCreate()
    const before = await readFile(file)
    const store = createWatchtowerKeyStore(
      fakeStorage({ failDecrypt: true }),
      file
    )
    try {
      await store.getOrCreate()
      expect.fail('getOrCreate should throw')
    } catch (error) {
      expect(error).to.be.instanceOf(WatchtowerKeyUnavailable)
    }
    expect(await readFile(file)).to.deep.equal(before)
  })

  it('returns the same key to two parallel getOrCreate calls', async () => {
    const store = createWatchtowerKeyStore(fakeStorage(), file)
    const [a, b] = await Promise.all([store.getOrCreate(), store.getOrCreate()])
    expect(a).to.equal(b)
    expect(await store.existing()).to.equal(a)
  })

  it('returns the same key when two stores create at once', async () => {
    const a = createWatchtowerKeyStore(fakeStorage(), file)
    const b = createWatchtowerKeyStore(fakeStorage(), file)
    const [left, right] = await Promise.all([a.getOrCreate(), b.getOrCreate()])
    expect(left).to.equal(right)
  })
})
