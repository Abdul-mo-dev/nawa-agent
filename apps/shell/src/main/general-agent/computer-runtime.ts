import { join, isAbsolute } from 'node:path'
import { access, stat } from 'node:fs/promises'
import { verifiedArchive, unpackFiles } from './computer-download'
import { configError } from './mcp-config'

// SHA-256 values from nodejs.org/dist/v24.24.0/SHASUMS256.txt.
const releases = {
  x64: {
    node: {
      bytes: 37858374,
      digest: '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
    },
  },
  arm64: {
    node: {
      bytes: 33985219,
      digest: 'e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f',
    },
  },
}

export function runtimeRelease(arch: string) {
  if (arch !== 'x64' && arch !== 'arm64')
    throw configError('Automatic setup requires Windows x64 or ARM64.')
  const { node } = releases[arch]
  const folder = 'node-v24.24.0-win-' + arch
  return {
    node: { ...node, folder, url: 'https://nodejs.org/dist/v24.24.0/' + folder + '.zip' },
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
