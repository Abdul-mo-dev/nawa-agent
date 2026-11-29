// Modified for Nawa: isolated browser/native-engine acceptance lifecycle.
import { spawn, type ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

export async function startBrowserEngine(
  root: string,
  mount: string,
): Promise<{ url: string; stop: () => Promise<void> }> {
  const require = createRequire(resolve('apps/browser/package.json'))
  const { ELECTRON_RUN_AS_NODE: _unused, ...env } = process.env
  const child: ChildProcess = spawn(
    require('electron'),
    [
      resolve('apps/browser'),
      '--port',
      '0',
      '--state-dir',
      join(root, 'state'),
      '--mount',
      mount,
      '--no-open',
    ],
    { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  const stop = async () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
    await new Promise<void>((done) => {
      const timeout = setTimeout(() => {
        child.kill('SIGKILL')
      }, 10_000)
      child.once('exit', () => {
        clearTimeout(timeout)
        done()
      })
      child.kill()
    })
  }
  try {
    const url = await new Promise<string>((done, fail) => {
      let log = ''
      const timeout = setTimeout(
        () => fail(new Error('Browser/native engine startup timed out')),
        30_000,
      )
      const consume = (chunk: Buffer) => {
        log = (log + chunk.toString()).slice(-32_000)
        const value = /http:\/\/127\.0\.0\.1:\d+\/#token=[a-f0-9]+/.exec(log)?.[0]
        if (value) {
          clearTimeout(timeout)
          done(value)
        }
      }
      child.stdout!.on('data', consume)
      child.stderr!.on('data', consume)
      child.once('error', (error) => {
        clearTimeout(timeout)
        fail(error)
      })
      child.once('exit', (code) => {
        clearTimeout(timeout)
        fail(new Error(`Browser/native engine exited (${code}) before startup`))
      })
    })
    return { url, stop }
  } catch (error) {
    await stop()
    throw error
  }
}
