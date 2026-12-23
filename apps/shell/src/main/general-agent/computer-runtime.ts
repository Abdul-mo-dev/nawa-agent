import { join, isAbsolute } from 'node:path'
import { access, readFile, stat } from 'node:fs/promises'
import { verifiedArchive, unpackFiles } from './computer-download'
import { configError, record } from './mcp-config'
import { engines } from '../../shared/computer-use'

// SHA-256 values from nodejs.org/dist/v24.24.0/SHASUMS256.txt and PyPI uv 0.10.9 wheel metadata.
const releases = {
  x64: {
    node: {
      bytes: 37858374,
      digest: '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
    },
    uv: {
      bytes: 24103389,
      digest: 'af79552276d8bd622048ab2d67ec22120a6af64d83963c46b1482218c27b571f',
      url: 'https://files.pythonhosted.org/packages/c9/e9/adf7a12136573937d12ac189569e2e90e7fad18b458192083df6986f3013/uv-0.10.9-py3-none-win_amd64.whl',
    },
  },
  arm64: {
    node: {
      bytes: 33985219,
      digest: 'e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f',
    },
    uv: {
      bytes: 22454171,
      digest: '47e18a0521d76293d4f60d129f520b18bddf1976b4a47b50f0fcb04fb6a9d40f',
      url: 'https://files.pythonhosted.org/packages/5e/49/4971affd9c62d26b3ff4a84dc6432275be72d9615d95f7bb9e027beeeed8/uv-0.10.9-py3-none-win_arm64.whl',
    },
  },
}

export function runtimeRelease(arch: string) {
  if (arch !== 'x64' && arch !== 'arm64')
    throw configError('Automatic setup requires Windows x64 or ARM64.')
  const { node, uv } = releases[arch]
  const folder = 'node-v24.24.0-win-' + arch
  return {
    node: { ...node, folder, url: 'https://nodejs.org/dist/v24.24.0/' + folder + '.zip' },
    uv,
  }
}

export const npmCli = (root: string) => join(root, 'node_modules/npm/bin/npm-cli.js')

export async function portableNode(cwd: string, signal: AbortSignal) {
  const release = runtimeRelease(process.arch).node
  const zip = await verifiedArchive('Node.js', release, signal)
  const root = join(cwd, 'runtime')
  await unpackFiles(
    zip,
    root,
    release.folder + '/',
    (name) => name === 'node.exe' || name === 'LICENSE' || name.startsWith('node_modules/npm/'),
    signal,
  )
  const command = join(root, 'node.exe')
  const cli = npmCli(root)
  await Promise.all([access(command), access(cli)])
  return { command, cli }
}

export async function portableUv(cwd: string, signal: AbortSignal) {
  const zip = await verifiedArchive('uv', runtimeRelease(process.arch).uv, signal)
  const root = join(cwd, 'runtime')
  await unpackFiles(zip, root, 'uv-0.10.9.data/scripts/', (name) => name === 'uv.exe', signal)
  await unpackFiles(
    zip,
    root,
    'uv-0.10.9.dist-info/',
    (name) => name.startsWith('licenses/'),
    signal,
  )
  const command = join(root, 'uv.exe')
  await access(command)
  return command
}

export async function windowsBrowser() {
  for (const path of [
    'Microsoft/Edge/Application/msedge.exe',
    'Google/Chrome/Application/chrome.exe',
  ]) {
    for (const root of [
      process.env['ProgramFiles(x86)'],
      process.env.ProgramFiles,
      process.env.LOCALAPPDATA,
    ]) {
      if (!root || !isAbsolute(root)) continue
      const file = join(root, path)
      if ((await stat(file).catch(() => undefined))?.isFile()) return file
    }
  }
}

export interface HcuLocation {
  directory: string
  // The packaged SHA-256 pin lives in the integrity-protected app.asar.
  packageJson?: string
}
export async function installHcu(cwd: string, signal: AbortSignal, location?: HcuLocation) {
  if (!location || process.platform !== 'win32')
    throw configError('Microsoft HCU requires the Windows computer-use bundle.')
  const json = await readFile(
    location.packageJson ?? join(location.directory, 'hcu.json'),
    'utf8',
  ).catch(() => {
    throw configError('HCU bundle missing. Reinstall Nawa or choose your own HCU executable.')
  })
  const metadata = JSON.parse(json)
  const entry = location.packageJson ? metadata.nawaHcu : metadata
  if (
    !record(entry) ||
    entry.arch !== process.arch ||
    entry.version !== engines.hcu.version ||
    typeof entry.bytes !== 'number' ||
    typeof entry.digest !== 'string' ||
    (entry.url !== undefined && typeof entry.url !== 'string')
  )
    throw configError('The HCU bundle does not match this Nawa installation.')
  const zip = await verifiedArchive(
    'Microsoft HCU',
    { bytes: entry.bytes, digest: entry.digest, url: entry.url },
    signal,
    join(location.directory, 'hcu.zip'),
  )
  const files = [
    'computer-use.exe',
    'computer-use-windows-provider.exe',
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
  ]
  if (files.some((name) => !zip.file(name))) throw configError('Incomplete HCU release.')
  await unpackFiles(
    zip,
    cwd,
    '',
    (name) => files.includes(name) || name.startsWith('licenses/'),
    signal,
  )
  return join(cwd, 'computer-use.exe')
}
