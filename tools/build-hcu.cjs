// Prepare the Windows Microsoft Hybrid Computer Use payload before electron-builder copies resources.
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} = require('node:fs')
const { join, resolve } = require('node:path')
const JSZip = require('jszip')

const version = '1.0.1'
const commit = '00eaeebe8ac0d275e46f875bdb5347e5f326faa1'
const root = resolve(__dirname, '..')
const exec = (file, args, cwd, env = process.env) =>
  execFileSync(file, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
    encoding: 'utf8',
    windowsHide: true,
  }).trim()

// The Go compiler runs only on the build host. Keep the fallback out of the installer.
async function compilerEnvironment(temp) {
  try {
    const version = /go1\.(\d+)/.exec(exec('go', ['version'], temp))
    if (version && Number(version[1]) >= 22) return process.env
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const arm = process.arch === 'arm64'
  const digest = arm
    ? 'b7e41817ec8dac63a69df507c489b0ea4d958e7fd14fd16e2cf3656b14abf2ef'
    : 'd32fac0b088b92c35df5c230fd5e8a71f3b68c5196c5c53dd349cbcb989e1847'
  const url = 'https://go.dev/dl/go1.27.5.windows-' + (arm ? 'arm64' : 'amd64') + '.zip'
  const response = await fetch(url, { signal: AbortSignal.timeout(240000) })
  if (!response.ok) throw Error('Unable to download the HCU build toolchain.')
  const data = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(data).digest('hex') !== digest)
    throw Error('Invalid Go build toolchain digest.')
  writeFileSync(join(temp, 'go.zip'), data)
  exec(join(process.env.SystemRoot, 'System32/tar.exe'), ['-xf', 'go.zip'], temp)
  return { ...process.env, PATH: join(temp, 'go/bin') + ';' + process.env.PATH }
}

async function prepareHcu(arch) {
  if (!['x64', 'arm64'].includes(arch)) throw Error('Unsupported HCU target')
  const dest = join(root, 'apps/shell/build/computer-use', arch)
  mkdirSync(dest, { recursive: true })
  const archive = join(dest, 'hcu.zip')
  const manifest = join(dest, 'hcu.json')
  const save = (info) => {
    const metadata = { version, arch, ...info }
    writeFileSync(manifest, JSON.stringify(metadata))
    return metadata
  }
  // Publisher-hosted builds must pin the exact archive independently of its URL.
  const url = process.env.NAWA_HCU_DOWNLOAD_URL
  if (url) {
    const parsed = new URL(url)
    const digest = process.env.NAWA_HCU_SHA256
    const bytes = Number(process.env.NAWA_HCU_BYTES)
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      !digest ||
      !/^[a-f0-9]{64}$/.test(digest) ||
      !Number.isSafeInteger(bytes) ||
      bytes <= 0 ||
      bytes > 256 * 1024 * 1024
    )
      throw Error(
        'Provide a public HTTPS NAWA_HCU_DOWNLOAD_URL, NAWA_HCU_SHA256 and NAWA_HCU_BYTES.',
      )
    rmSync(archive, { force: true })
    return save({ url, digest, bytes })
  }
  const work = join(root, '.task')
  mkdirSync(work, { recursive: true })
  const temp = mkdtempSync(join(work, 'hcu-build-'))
  try {
    exec(
      'git',
      [
        'clone',
        '--quiet',
        '--depth=1',
        '--branch=v' + version,
        'https://github.com/microsoft/Hybrid-Computer-Use.git',
        'source',
      ],
      temp,
    )
    const source = join(temp, 'source')
    if (exec('git', ['rev-parse', 'HEAD'], source) !== commit)
      throw Error('Unexpected Microsoft HCU revision.')
    const output = join(temp, 'release')
    exec(
      'pwsh',
      [
        '-NoProfile',
        '-File',
        join(source, 'computer-use/native/windows/build.ps1'),
        '-Architecture',
        arch === 'x64' ? 'amd64' : 'arm64',
        '-OutputDirectory',
        output,
      ],
      source,
      await compilerEnvironment(temp),
    )
    const zip = new JSZip()
    function include(path) {
      const dir = join(output, path)
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const name = path + entry.name
        if (entry.isDirectory()) include(name + '/')
        else if (entry.isFile()) zip.file(name, readFileSync(join(output, name)))
        else throw Error('Unexpected HCU release entry.')
      }
    }
    include('')
    for (const name of [
      'computer-use.exe',
      'computer-use-windows-provider.exe',
      'THIRD_PARTY_NOTICES.md',
      'LICENSE',
    ])
      if (!zip.file(name)) throw Error('HCU release missing ' + name)
    const data = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 1 },
    })
    writeFileSync(archive, data)
    return save({ bytes: data.length, digest: createHash('sha256').update(data).digest('hex') })
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}
module.exports = { prepareHcu }
if (require.main === module)
  prepareHcu(process.argv[2] ?? process.arch)
    .then(console.log)
    .catch((error) => {
      console.error(error)
      process.exitCode = 1
    })
