import { join } from 'node:path'
import { verifiedArchive, unpackFiles } from './computer-download'
import { engines } from '../../shared/computer-use'
import { configError } from './mcp-config'

// GitHub release digests for cua-driver-rs-v0.79.3. A release bump requires reviewing both archives.
const releases = {
  x64: {
    target: 'x86_64',
    bytes: 34114396,
    digest: '667966bce189e6fe86032096f5a632bdc05508064a04062476e77a15aa01c10d',
  },
  arm64: {
    target: 'arm64',
    bytes: 31784915,
    digest: 'a8d774c838ab3aae1858012cc6c5e22884d52e145801f28f1aa8b15b192bf508',
  },
}
export function cuaRelease(arch: string) {
  if (arch !== 'x64' && arch !== 'arm64')
    throw configError('Cua Driver requires Windows x64 or ARM64.')
  const release = releases[arch]
  const version = engines.cua.version
  return {
    ...release,
    url:
      'https://github.com/trycua/cua/releases/download/cua-driver-rs-v' +
      version +
      '/cua-driver-rs-' +
      version +
      '-windows-' +
      release.target +
      '-binary.zip',
  }
}
export async function installCua(cwd: string, abort: AbortSignal) {
  if (process.platform !== 'win32') throw configError('Managed Cua Driver requires Windows.')
  const release = cuaRelease(process.arch)
  const zip = await verifiedArchive('Cua Driver', release, abort)
  const names = [
    'cua-driver.exe',
    'cua-cursor-theme.exe',
    'cua-driver-uia.exe',
    'cua_driver_sdk.dll',
    'cua_driver_node_runtime.node',
  ]
  if (names.some((name) => !zip.file(name))) throw configError('Incomplete Cua Driver package.')
  await unpackFiles(zip, cwd, '', (name) => names.includes(name), abort)
  return join(cwd, 'cua-driver.exe')
}
