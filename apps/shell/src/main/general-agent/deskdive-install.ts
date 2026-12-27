import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { chmod, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { engines } from '../../shared/computer-use'
import { verifiedArchive, verifiedDownload, unpackFiles } from './computer-download'
import { configError } from './mcp-config'

// GitHub v0.5.1 release assets. Review all sizes and SHA256SUMS before changing the pin.
const releases = new Map<string, [string, number, string]>([
  [
    'win32-x64',
    [
      'x86_64-pc-windows-msvc.zip',
      8096481,
      '0c2884c875c00d1687a29beed7c20c1cacb06ec3cf1fd5f4035b0a06461f3421',
    ],
  ],
  [
    'darwin-arm64',
    [
      'aarch64-apple-darwin.tar.gz',
      7054843,
      '14c097b4ce11b08617ab1430d64b4703d9dadfca1845f432a3014b205be7b0cc',
    ],
  ],
  [
    'darwin-x64',
    [
      'x86_64-apple-darwin.tar.gz',
      7522847,
      '177f0c1006ea649b2bd00abaa942881dd7fc7d71325aaea3815232be769f1a02',
    ],
  ],
  [
    'linux-arm64',
    [
      'aarch64-unknown-linux-gnu.tar.gz',
      7962062,
      'f1828d356c3f87d9d89a3c398663799f824beb613125939e119a7468d7693202',
    ],
  ],
  [
    'linux-x64',
    [
      'x86_64-unknown-linux-gnu.tar.gz',
      8473368,
      'af0a0d12e06981c0203c8e3239f637087fb2f29eeaa6f9cdd02bd93d513e5a6c',
    ],
  ],
])
export function deskDiveRelease(platform: string, arch: string) {
  const release = releases.get(platform + '-' + arch)
  if (!release) throw configError('DeskDive requires Windows x64, macOS or Linux x64/ARM64.')
  const [target, bytes, digest] = release
  return {
    bytes,
    digest,
    url:
      'https://github.com/lymvista/DeskDive/releases/download/v' +
      engines.deskdive.version +
      '/deskdive-' +
      target,
  }
}
export async function installDeskDive(cwd: string, signal: AbortSignal) {
  const release = deskDiveRelease(process.platform, process.arch)
  const files = ['LICENSE-MIT', 'LICENSE-APACHE', 'NOTICE']
  const windows = process.platform === 'win32'
  const exe = join(cwd, windows ? 'deskdive.exe' : 'deskdive')
  const run = promisify(execFile)
  const options = { cwd, signal, windowsHide: true, timeout: 30000 }
  if (windows) {
    const zip = await verifiedArchive('DeskDive', release, signal)
    files.push('deskdive.exe')
    if (files.some((name) => !zip.file(name))) throw configError('Incomplete DeskDive release.')
    await unpackFiles(
      zip,
      cwd,
      '',
      (name) => files.includes(name) || name.startsWith('THIRD_PARTY_LICENSES/'),
      signal,
    )
  } else {
    const data = await verifiedDownload('DeskDive', release, signal)
    const path = join(cwd, 'release.tar.gz')
    await writeFile(path, data, { signal, flag: 'wx', mode: 0o600 })
    try {
      await run(
        '/usr/bin/tar',
        ['-xzf', path, 'deskdive', ...files, 'THIRD_PARTY_LICENSES'],
        options,
      )
      await chmod(exe, 0o700)
    } finally {
      await rm(path, { force: true })
    }
  }
  const { stdout } = await run(exe, ['--version'], options)
  if (stdout.trim() !== 'deskdive ' + engines.deskdive.version)
    throw configError('Unsupported DeskDive version.')
  return exe
}
