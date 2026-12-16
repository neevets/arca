import { join } from 'node:path'
import { app, BrowserWindow, dialog, Menu, nativeTheme } from 'electron'
import { z } from 'zod'
import { createRegistrar } from './core/ipc/handle'
import { cleanupTempFiles, registerFiles } from './ipc/files'
import { registerFinance } from './ipc/finance'
import { registerSystem } from './ipc/system'
import { electronProtector } from './platform'
import { hardenSessions, isAppUrl, registerAppScheme, serveRenderer, APP_ORIGIN } from './security'
import { Session, type Ready } from './session'

z.config(z.locales.es())

const devServerUrl = !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined

// Permite aislar los datos (pruebas E2E o perfiles separados).
if (process.env['ARCA_USER_DATA_DIR']) app.setPath('userData', process.env['ARCA_USER_DATA_DIR'])

// Sandbox del sistema en todos los procesos. Solo las pruebas automáticas sin empaquetar
// (contenedores de CI que se ejecutan como root) pueden desactivarlo; cada renderer
// mantiene igualmente sandbox: true en sus webPreferences.
if (!app.isPackaged && process.env['ARCA_E2E_NO_SANDBOX'] === '1') {
  app.commandLine.appendSwitch('no-sandbox')
} else {
  app.enableSandbox()
}
// Formularios de fecha y textos del sistema en español.
app.commandLine.appendSwitch('lang', 'es-ES')
registerAppScheme()

if (!app.requestSingleInstanceLock()) {
  app.quit()
}

let mainWindow: BrowserWindow | null = null

function onReady({ services, backup }: Ready): void {
  try {
    services.recurring.processDue()
  } catch (err) {
    console.error('Error al registrar recurrencias:', err)
  }
  void backup.runAutoBackupIfDue()
}

const session = new Session(
  join(app.getPath('userData'), 'data'),
  electronProtector,
  app.getVersion(),
  onReady,
)

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 760,
    minHeight: 560,
    show: false,
    title: 'Arca',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0d10' : '#f7f7f8',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true,
      devTools: !app.isPackaged,
    },
  })
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => {
    mainWindow = null
  })
  if (devServerUrl) void mainWindow.loadURL(devServerUrl)
  else void mainWindow.loadURL(`${APP_ORIGIN}/index.html`)
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

app.whenReady().then(async () => {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
  hardenSessions(devServerUrl)
  serveRenderer(join(__dirname, '../renderer'))

  const { handle, assertComplete } = createRegistrar((url) => isAppUrl(url, devServerUrl))
  registerSystem(handle, session)
  registerFinance(handle, session)
  registerFiles(handle, session)
  assertComplete()

  try {
    await session.start()
  } catch (err) {
    dialog.showErrorBox(
      'Arca no puede abrir tus datos',
      err instanceof Error ? err.message : String(err),
    )
    app.quit()
    return
  }
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('will-quit', () => {
  cleanupTempFiles()
  session.close()
})
