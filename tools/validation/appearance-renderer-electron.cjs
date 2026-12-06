// Electron entry for appearance-renderer.cjs; only the data/IPC boundary is mocked.
const { app, BrowserWindow } = require('electron')
const path = require('node:path')

app.setPath('userData', process.env.NAWA_APPEARANCE_PROFILE)
app.whenReady().then(() => {
  const window = new BrowserWindow({
    width: 1366,
    height: 768,
    show: false,
    webPreferences: {
      offscreen: true,
      contextIsolation: false,
      nodeIntegration: false,
      preload: path.join(__dirname, 'appearance-renderer-preload.cjs'),
    },
  })
  window.webContents.session.webRequest.onBeforeRequest((request, done) => {
    done({ cancel: !/^(file|data|blob):/.test(request.url) })
  })
  void window.loadFile(path.resolve(__dirname, '../../apps/shell/out/renderer/index.html'))
})
