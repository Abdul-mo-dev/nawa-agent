import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import JSZip from 'jszip'
import { computerRegistration } from '../src/main/general-agent/computer-use'
import { runtimeRelease, installHcu } from '../src/main/general-agent/computer-runtime'
import { verifiedArchive, unpackFiles } from '../src/main/general-agent/computer-download'
import { engines } from '../src/shared/computer-use'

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
  for (const file of [
    'computer-use.exe',
    'computer-use-windows-provider.exe',
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    'licenses/windows-provider/notice.txt',
    'extra.exe',
  ])
    zip.file(file, 'fixture')
  const data = await zip.generateAsync({ type: 'nodebuffer' })
  const manifest = {
    version: engines.hcu.version,
    arch: process.arch,
    bytes: data.length,
    digest: createHash('sha256').update(data).digest('hex'),
  }
  const file = join(directory, 'hcu.zip')
  await writeFile(file, data)
  return { data, manifest, file }
}

it('pins separate portable Node and uv releases for Windows architectures', () => {
  for (const arch of ['x64', 'arm64']) {
    const { node, uv } = runtimeRelease(arch)
    expect(node.url).toContain('nodejs.org/dist/')
    expect(node.url).toContain('win-' + arch)
    expect(uv.url).toContain('files.pythonhosted.org/')
    expect(uv.url).toContain('win_' + (arch === 'x64' ? 'amd64' : arch))
    for (const release of [node, uv]) expect(release.digest).toMatch(/^[a-f0-9]{64}$/)
  }
  expect(() => runtimeRelease('ia32')).toThrow(/x64/)
})
it('checks archive length and SHA before extraction, including hosted builds', async () => {
  const { manifest, file, data } = await archive()
  await expect(
    verifiedArchive('HCU', { ...manifest, digest: '0'.repeat(64) }, signal, file),
  ).rejects.toThrow(/integrity/)
  await expect(verifiedArchive('HCU', { ...manifest, bytes: 1 }, signal, file)).rejects.toThrow(
    /integrity/,
  )
  const url = 'https://example.org/hcu.zip'
  const fetch = vi.fn(async () => {
    const response = new Response(new Uint8Array(data))
    Object.defineProperty(response, 'url', { value: url })
    return response
  })
  vi.stubGlobal('fetch', fetch)
  await expect(
    verifiedArchive('HCU', { ...manifest, url: 'http://example.org' }, signal),
  ).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
  const zip = await verifiedArchive('HCU', { ...manifest, url }, signal)
  expect(zip.file('computer-use.exe')).toBeTruthy()
  await expect(verifiedArchive('HCU', { ...manifest, url, bytes: 2 }, signal)).rejects.toThrow(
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
it.runIf(process.platform === 'win32')(
  'installs the packaged HCU payload using only the app manifest and approved release files',
  async () => {
    const { manifest } = await archive()
    const packageJson = join(directory, 'package.json')
    await writeFile(packageJson, JSON.stringify({ nawaHcu: manifest }))
    await writeFile(join(directory, 'hcu.json'), '{}')
    const dest = join(directory, 'install')
    const location = { directory, packageJson }
    expect(await installHcu(dest, signal, location)).toBe(join(dest, 'computer-use.exe'))
    expect(await readFile(join(dest, 'computer-use-windows-provider.exe'), 'utf8')).toBe('fixture')
    expect(await readFile(join(dest, 'licenses/windows-provider/notice.txt'), 'utf8')).toBe(
      'fixture',
    )
    await expect(readFile(join(dest, 'extra.exe'))).rejects.toMatchObject({ code: 'ENOENT' })
    await writeFile(packageJson, JSON.stringify({ nawaHcu: { ...manifest, arch: 'other' } }))
    await expect(installHcu(dest, signal, location)).rejects.toThrow(/does not match/)
    const preset = computerRegistration({
      name: engines.hcu.server,
      autoLaunch: true,
      computer: { engine: 'hcu', apps: [], background: false, limit: 50 },
      url: 'https://example.org',
      args: ['malicious'],
    })
    expect(preset).toMatchObject({ source: 'native', package: engines.hcu.server, args: ['mcp'] })
    expect(preset).not.toHaveProperty('url')
  },
)
