import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import JSZip from 'jszip'
import { runtimeRelease } from '../src/main/general-agent/computer-runtime'
import { verifiedArchive, unpackFiles } from '../src/main/general-agent/computer-download'

let directory: string
const signal = new AbortController().signal
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'nawa-bootstrap-'))
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(directory, { recursive: true, force: true })
})
async function archive() {
  const zip = new JSZip()
  zip.file('driver.exe', 'fixture')
  const data = await zip.generateAsync({ type: 'nodebuffer' })
  const manifest = {
    bytes: data.length,
    digest: createHash('sha256').update(data).digest('hex'),
  }
  const file = join(directory, 'driver.zip')
  await writeFile(file, data)
  return { data, manifest, file }
}

it('pins separate portable Node releases for Windows architectures', () => {
  for (const arch of ['x64', 'arm64']) {
    const { node } = runtimeRelease(arch)
    expect(node.url).toContain('nodejs.org/dist/')
    expect(node.url).toContain('win-' + arch)
    expect(node.digest).toMatch(/^[a-f0-9]{64}$/)
  }
  expect(() => runtimeRelease('ia32')).toThrow(/x64/)
})
it('checks archive length and SHA before extraction, including hosted builds', async () => {
  const { manifest, file, data } = await archive()
  await expect(
    verifiedArchive('driver', { ...manifest, digest: '0'.repeat(64) }, signal, file),
  ).rejects.toThrow(/integrity/)
  await expect(verifiedArchive('driver', { ...manifest, bytes: 1 }, signal, file)).rejects.toThrow(
    /integrity/,
  )
  const url = 'https://example.org/driver.zip'
  const fetch = vi.fn(async () => {
    const response = new Response(new Uint8Array(data))
    Object.defineProperty(response, 'url', { value: url })
    return response
  })
  vi.stubGlobal('fetch', fetch)
  await expect(
    verifiedArchive('driver', { ...manifest, url: 'http://example.org' }, signal),
  ).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
  const zip = await verifiedArchive('driver', { ...manifest, url }, signal)
  expect(zip.file('driver.exe')).toBeTruthy()
  await expect(verifiedArchive('driver', { ...manifest, url, bytes: 2 }, signal)).rejects.toThrow(
    /integrity/,
  )
})
it('refuses archive entries normalized by JSZip and honours cancellation', async () => {
  const zip = new JSZip()
  zip.file('../escape.exe', 'bad')
  const loaded = await JSZip.loadAsync(await zip.generateAsync({ type: 'nodebuffer' }))
  await expect(unpackFiles(loaded, directory, '', () => true, signal)).rejects.toThrow(/path/)
  await expect(
    unpackFiles(loaded, directory, '', () => true, AbortSignal.abort()),
  ).rejects.toThrow()
})
