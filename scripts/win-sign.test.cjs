const assert = require('node:assert/strict')
const { join, resolve } = require('node:path')
const { test } = require('node:test')
const signing = require('./win-sign.cjs')
const { windowsSigningSettings, signWindowsFile } = signing

const releaseEnv = {
  NAWA_WIN_SIGN_MODE: 'production',
  NAWA_WIN_SIGN_CERT_THUMBPRINT: '1a'.repeat(20),
  NAWA_WIN_SIGN_TIMESTAMP_URL: 'https://timestamp.example.test',
}

test('signing is opt-in and production requires a valid certificate and timestamp URL', () => {
  assert.equal(windowsSigningSettings({}), null)
  assert.throws(() => windowsSigningSettings({ NAWA_WIN_SIGN_MODE: 'on' }), /test.*production/)
  assert.throws(() => windowsSigningSettings({ NAWA_WIN_SIGN_MODE: 'test' }), /THUMBPRINT/)
  assert.throws(
    () => windowsSigningSettings({ ...releaseEnv, NAWA_WIN_SIGN_TIMESTAMP_URL: '' }),
    /requires NAWA_WIN_SIGN_TIMESTAMP_URL/,
  )
  assert.throws(
    () =>
      windowsSigningSettings({ ...releaseEnv, NAWA_WIN_SIGN_TIMESTAMP_URL: 'http://example.test' }),
    /HTTPS URL/,
  )
  assert.throws(
    () => windowsSigningSettings({ ...releaseEnv, NAWA_WIN_SIGNTOOL_PATH: './signtool.exe' }),
    /absolute path/,
  )
  assert.equal(
    windowsSigningSettings({
      ...releaseEnv,
      NAWA_WIN_SIGN_MODE: 'test',
      NAWA_WIN_SIGN_TIMESTAMP_URL: '',
    }).timestampUrl,
    '',
  )
})

test('SignTool signs using SHA-256, then verifies the timestamped Authenticode signature', () => {
  const calls = []
  const settings = windowsSigningSettings(releaseEnv)
  const artifact = resolve('staged app', 'Nawa Setup.exe')
  signWindowsFile(settings, artifact, (tool, args) => calls.push([tool, args]))
  assert.deepEqual(calls, [
    [
      'signtool.exe',
      [
        'sign',
        '/s',
        'My',
        '/sha1',
        settings.thumbprint,
        '/fd',
        'SHA256',
        '/tr',
        settings.timestampUrl,
        '/td',
        'SHA256',
        artifact,
      ],
    ],
    ['signtool.exe', ['verify', '/pa', '/tw', artifact]],
  ])
  assert.throws(
    () =>
      signWindowsFile(settings, artifact, (_tool, [operation]) => {
        if (operation === 'verify') throw new Error('Invalid signature')
      }),
    /Invalid signature/,
  )
})

test('packaging signs the Electron artifacts and the packaged copies of native helpers', async (t) => {
  const paths = []
  t.mock.method(signing, 'signWindowsFile', (_settings, artifact) => paths.push(artifact))
  const configPath = require.resolve('../apps/shell/electron-builder.cjs')
  const originalEnv = Object.fromEntries(
    Object.keys(releaseEnv).map((key) => [key, process.env[key]]),
  )
  const staging = resolve('test-staging', 'win-unpacked')
  const installer = resolve('test-staging', 'Nawa Setup.exe')
  Object.assign(process.env, releaseEnv)
  try {
    const config = require(configPath)
    assert.equal(config.win.forceCodeSigning, true)
    assert.equal(
      config.win.signtoolOptions.certificateSha1,
      releaseEnv.NAWA_WIN_SIGN_CERT_THUMBPRINT.toUpperCase(),
    )
    await config.win.signtoolOptions.sign({ path: installer })
    await config.afterPack({ electronPlatformName: 'linux', appOutDir: staging })
    await config.afterPack({ electronPlatformName: 'win32', appOutDir: staging })
    assert.deepEqual(paths, [
      installer,
      join(staging, 'resources', 'native', 'xlsx-sidecar.exe'),
      join(staging, 'resources', 'ocr', 'win-ocr.exe'),
    ])
  } finally {
    delete require.cache[configPath]
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
