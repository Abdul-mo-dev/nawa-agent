const { execFileSync } = require('node:child_process')
const { isAbsolute, resolve } = require('node:path')

function windowsSigningSettings(env) {
  const mode = env.NAWA_WIN_SIGN_MODE
  if (!mode) return null
  if (mode !== 'test' && mode !== 'production') {
    throw new Error('NAWA_WIN_SIGN_MODE must be "test" or "production".')
  }

  const thumbprint = env.NAWA_WIN_SIGN_CERT_THUMBPRINT?.trim()
  if (!thumbprint || !/^[a-f0-9]{40}$/i.test(thumbprint)) {
    throw new Error(
      'Set NAWA_WIN_SIGN_CERT_THUMBPRINT to the 40-digit Windows certificate thumbprint.',
    )
  }

  const toolPath = env.NAWA_WIN_SIGNTOOL_PATH?.trim()
  if (toolPath && !isAbsolute(toolPath)) {
    throw new Error('NAWA_WIN_SIGNTOOL_PATH must be an absolute path to the Windows SDK SignTool.')
  }

  const timestampUrl = env.NAWA_WIN_SIGN_TIMESTAMP_URL?.trim()
  if (timestampUrl) {
    const url = URL.parse(timestampUrl)
    if (url?.protocol !== 'https:' || url.username || url.password) {
      throw new Error('NAWA_WIN_SIGN_TIMESTAMP_URL must be an HTTPS URL without credentials.')
    }
  } else if (mode === 'production') {
    throw new Error('Production Windows signing requires NAWA_WIN_SIGN_TIMESTAMP_URL.')
  }

  return {
    toolPath: toolPath || 'signtool.exe',
    thumbprint: thumbprint.toUpperCase(),
    timestampUrl,
  }
}

function signWindowsFile(settings, file, run = execFileSync) {
  const filePath = resolve(file)
  const sign = ['sign', '/s', 'My', '/sha1', settings.thumbprint, '/fd', 'SHA256']
  const verify = ['verify', '/pa']
  if (settings.timestampUrl) {
    sign.push('/tr', settings.timestampUrl, '/td', 'SHA256')
    verify.push('/tw')
  }
  const options = { stdio: 'inherit', windowsHide: true }
  try {
    run(settings.toolPath, [...sign, filePath], options)
    run(settings.toolPath, [...verify, filePath], options)
  } catch (cause) {
    if (cause.code === 'ENOENT') {
      throw new Error('Windows SDK SignTool was not found. Set NAWA_WIN_SIGNTOOL_PATH.', { cause })
    }
    throw cause
  }
}

module.exports = { windowsSigningSettings, signWindowsFile }
