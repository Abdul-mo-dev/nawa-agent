import { installCua } from './cua-install'
import {
  installHcu,
  npmCli,
  portableNode,
  portableUv,
  windowsBrowser,
  type HcuLocation,
} from './computer-runtime'
import { engines, type Engine } from '../../shared/computer-use'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { configError, record } from './mcp-config'

const execute = promisify(execFile)
const win = process.platform === 'win32'
const binPattern = /^[\w][\w.-]*$/
const npmPattern = /^((?:@[\w-][\w.-]*\/)?[\w-][\w.-]*)(?:@([\w][\w.+-]*))?$/
const pythonPattern = /^([\w][\w.-]*)(?:==([\w][\w.+-]*))?$/

async function find(name: string) {
  for (const path of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(path)) continue
    const candidate = join(path, name + (win ? '.exe' : ''))
    if (await lstat(candidate).catch(() => undefined)) return realpath(candidate)
  }
  throw configError('Install ' + name + ' and restart Nawa before installing this package.')
}

async function run(
  command: string,
  args: string[],
  cwd: string,
  signal: AbortSignal,
  env: NodeJS.ProcessEnv = process.env,
) {
  try {
    const { stdout } = await execute(command, args, {
      cwd,
      env,
      signal,
      timeout: 300000,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    })
    return stdout
  } catch (error) {
    if (signal.aborted) throw configError('Launch cancelled.')
    // Package runners can echo private registry URLs and auth data. Only report known codes.
    const code = (error as { stderr?: string }).stderr?.match(
      /\b(E404|E401|E403|ETIMEDOUT|ENOTFOUND|ECONNRESET|ENOSPC|EACCES|ETARGET)\b/,
    )?.[1]
    throw configError(
      'Package installation failed' +
        (code ? ' (' + code + ')' : '') +
        '. Check the package, version, network and registry permissions.',
    )
  }
}

async function npmRunner(cwd: string, signal: AbortSignal, managed: boolean) {
  try {
    const command = await find('node')
    const cli = win ? npmCli(dirname(command)) : await find('npm')
    await access(cli).catch(() => {
      throw configError('Install npm alongside Node.js and restart Nawa.')
    })
    if (managed && win) {
      const version = await run(command, ['--version'], cwd, signal)
      if (!/^v\d+\./.test(version) || parseInt(version.slice(1), 10) < 20)
        throw configError('Node.js 20 or newer required.')
      await run(command, [cli, '--version'], cwd, signal)
    }
    return { command, cli }
  } catch (error) {
    if (!managed || !win || signal.aborted) throw error
    return portableNode(cwd, signal)
  }
}

async function uvRunner(cwd: string, signal: AbortSignal, managed: boolean) {
  try {
    const uv = await find('uv')
    if (managed && win) {
      const match = /^uv (\d+)\.(\d+)/.exec(await run(uv, ['--version'], cwd, signal))
      if (!match || (+match[1] === 0 && +match[2] < 9))
        throw configError('A newer uv version is required.')
    }
    return uv
  } catch (error) {
    if (!managed || !win || signal.aborted) throw error
    return portableUv(cwd, signal)
  }
}

async function playwrightBrowser(cwd: string, node: string, signal: AbortSignal) {
  const existing = await windowsBrowser()
  if (existing) return existing
  const browsers = join(cwd, 'browsers')
  const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsers }
  const cli = join(cwd, 'node_modules/playwright/cli.js')
  await run(node, [cli, 'install', 'chromium', '--no-shell'], cwd, signal, env)
  const path = (
    await run(node, ['-p', "require('playwright').chromium.executablePath()"], cwd, signal, env)
  ).trim()
  const rel = relative(browsers, path)
  if (!isAbsolute(path) || isAbsolute(rel) || rel.startsWith('..') || !(await lstat(path)).isFile())
    throw configError('Could not verify the Playwright browser.')
  return path
}

/** Recognize only the exact command layouts previously emitted by Settings. */
export function legacyPackage(entry: Record<string, unknown>) {
  const { command, args } = entry
  if (
    entry.managed ||
    entry.cwd ||
    !Array.isArray(args) ||
    !args.every((value) => typeof value === 'string')
  )
    return
  let spec: string | undefined
  let bin: string | undefined
  let offset: number
  if (command === 'npx' && args[0] === '--yes') {
    if (args[1] === '--') {
      spec = args[2]
      offset = 3
    } else if (args[1] === '--package' && args[3] === '--') {
      spec = args[2]
      bin = args[4]
      offset = 5
    } else return
  } else if (command === 'uvx') {
    if (args[0] === '--') {
      spec = args[1]
      offset = 2
    } else if (args[0] === '--from') {
      spec = args[1]
      bin = args[2]
      offset = 3
    } else return
  } else return
  if (
    !spec ||
    args.length < offset ||
    !(command === 'npx' ? npmPattern : pythonPattern).test(spec) ||
    (bin && !binPattern.test(bin))
  )
    return
  return { source: command === 'npx' ? 'npm' : 'uvx', spec, bin, args: args.slice(offset) }
}

export function managedInfo(value: unknown) {
  if (
    !record(value) ||
    typeof value.id !== 'string' ||
    !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(value.id) ||
    (value.source !== 'npm' && value.source !== 'uvx' && value.source !== 'native') ||
    typeof value.name !== 'string' ||
    typeof value.version !== 'string' ||
    typeof value.bin !== 'string' ||
    !binPattern.test(value.bin)
  )
    return
  return {
    id: value.id,
    source: value.source as 'npm' | 'uvx' | 'native',
    name: value.name,
    version: value.version,
    bin: value.bin,
  }
}

export async function uninstallPackage(directory: string, name: string, managed: unknown) {
  const info = managedInfo(managed)
  if (!info) return
  const root = join(directory, 'mcp-packages')
  const target = join(root, info.id)
  for (const path of [root, target]) {
    const stat = await lstat(path).catch(() => undefined)
    if (!stat) return
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw configError('Invalid managed package path.')
  }
  if ((await readFile(join(target, '.nawa-owner'), 'utf8')) !== name)
    throw configError('Cannot verify package ownership.')
  await rm(target, { recursive: true, force: true, maxRetries: 3 })
}

export async function installPackage(
  directory: string,
  name: string,
  source: unknown,
  spec: unknown,
  bin: unknown,
  signal: AbortSignal,
  engine?: Engine,
  hcu?: HcuLocation,
) {
  if (
    (source !== 'npm' && source !== 'uvx' && source !== 'native') ||
    typeof spec !== 'string' ||
    (source === 'native' &&
      spec !== 'cua-driver' &&
      !(engine === 'hcu' && spec === engines.hcu.server))
  )
    throw configError('Invalid package.')
  const match = (source === 'npm' ? npmPattern : pythonPattern).exec(spec.trim())
  if (!match || match[1].startsWith('-') || spec.length > 214)
    throw configError('Enter a registry package name, optionally pinned to a version.')
  const packageName = match[1]
  if (bin !== undefined && bin !== '' && (typeof bin !== 'string' || !binPattern.test(bin)))
    throw configError('Enter a valid package executable.')
  const id = randomUUID()
  const root = join(directory, 'mcp-packages')
  const cwd = join(root, id)
  await mkdir(root, { recursive: true, mode: 0o700 })
  if ((await lstat(root)).isSymbolicLink()) throw configError('Invalid managed package path.')
  await mkdir(cwd, { mode: 0o700 })
  try {
    await writeFile(join(cwd, '.nawa-owner'), name)
    let version: string
    let command: string
    let browser: string | undefined
    let executable = typeof bin === 'string' ? bin : ''
    const prefix: string[] = []
    if (source === 'native') {
      const isHcu = packageName === engines.hcu.server
      command = isHcu ? await installHcu(cwd, signal, hcu) : await installCua(cwd, signal)
      version = (isHcu ? engines.hcu : engines.cua).version
      executable = isHcu ? 'computer-use' : 'cua-driver'
    } else if (source === 'npm') {
      const runner = await npmRunner(
        cwd,
        signal,
        engine === 'playwright' || engine === 'terminator',
      )
      command = runner.command
      const { cli } = runner
      await writeFile(join(cwd, 'package.json'), '{"private":true}')
      await run(
        command,
        [
          cli,
          'install',
          '--prefix',
          cwd,
          '--no-audit',
          ...(engine === 'playwright' || packageName === 'terminator-mcp-agent'
            ? ['--ignore-scripts', '--include=optional']
            : []),
          '--no-fund',
          '--save-exact',
          '--',
          spec.trim(),
        ],
        cwd,
        signal,
      )
      const pkg = join(cwd, 'node_modules', packageName)
      const manifest = JSON.parse(await readFile(join(pkg, 'package.json'), 'utf8'))
      version = manifest.version
      const defaultName = packageName.split('/').pop()!
      const bins = typeof manifest.bin === 'string' ? { [defaultName]: manifest.bin } : manifest.bin
      if (!executable && record(bins))
        executable = Object.keys(bins).length === 1 ? Object.keys(bins)[0] : defaultName
      if (
        !record(bins) ||
        !Object.hasOwn(bins, executable) ||
        typeof bins[executable] !== 'string' ||
        !binPattern.test(executable)
      )
        throw configError('Select an executable published by this package.')
      const entry = await realpath(resolve(pkg, bins[executable] as string))
      const rel = relative(pkg, entry)
      if (isAbsolute(rel) || rel.startsWith('..' + sep) || !(await lstat(entry)).isFile())
        throw configError('Invalid package executable path.')
      prefix.push(entry)
      if (win && engine === 'playwright') browser = await playwrightBrowser(cwd, command, signal)
    } else {
      const uv = await uvRunner(cwd, signal, engine === 'windows')
      const env =
        engine === 'windows'
          ? { ...process.env, UV_PYTHON_INSTALL_DIR: join(cwd, 'python') }
          : process.env
      const venv = join(cwd, 'venv')
      const scripts = join(venv, win ? 'Scripts' : 'bin')
      const python = join(scripts, win ? 'python.exe' : 'python')
      await run(
        uv,
        [
          'venv',
          ...(packageName.toLowerCase().replaceAll('_', '-') === 'windows-mcp'
            ? ['--python', '3.14']
            : []),
          venv,
        ],
        cwd,
        signal,
        env,
      )
      await run(uv, ['pip', 'install', '--python', python, spec.trim()], cwd, signal, env)
      const metadata = await run(
        uv,
        ['pip', 'show', '--python', python, packageName],
        cwd,
        signal,
        env,
      )
      version = /^Version:\s*(\S+)/im.exec(metadata)?.[1] ?? ''
      executable ||= packageName
      command = join(scripts, executable + (win ? '.exe' : ''))
      await access(command).catch(() => {
        throw configError('Specify the installed Python console script name.')
      })
    }
    if (typeof version !== 'string' || !/^[\w][\w.+-]*$/.test(version))
      throw configError('Missing installed version.')
    return {
      command,
      cwd,
      prefix,
      browser,
      managed: { id, source, name: packageName, version, bin: executable },
    }
  } catch (error) {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    if (signal.aborted) throw configError('Launch cancelled.')
    if (error instanceof Error && error.message.startsWith('General Agent MCP configuration:'))
      throw error
    throw configError('Could not verify the installed package. Check the package and executable.')
  }
}
