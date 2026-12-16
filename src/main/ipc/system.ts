import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, dialog } from 'electron'
import { AppError } from '../core/errors'
import type { Registrar } from '../core/ipc/handle'
import { BACKUP_EXTENSION } from '../modules/backup/service'
import { completeOnboarding } from '../modules/onboarding/service'
import type { Session } from '../session'

export function defaultBackupFolder(): string {
  return join(app.getPath('documents'), 'Arca', 'Copias de seguridad')
}

export function registerSystem(handle: Registrar, session: Session): void {
  const r = () => session.requireReady()

  handle('app.info', () => ({
    version: app.getVersion(),
    dataPath: session.dbPath,
    platform: process.platform,
  }))

  handle('session.status', () => session.status())
  handle('session.unlock', async ({ password }) => {
    await session.unlock(password)
    return session.status()
  })

  handle('settings.get', () => {
    const st = r().services.settings
    return {
      userName: st.get('userName'),
      currency: st.get('currency'),
      onboardingCompleted: st.get('onboardingCompleted'),
      emergencyTargetMonths: st.get('emergencyTargetMonths'),
      essentialMonthlyOverrideCents: st.get('essentialMonthlyOverrideCents'),
    }
  })
  handle('settings.update', (input) => {
    const st = r().services.settings
    if (input.userName !== undefined) st.set('userName', input.userName)
    if (input.currency !== undefined) st.set('currency', input.currency)
    return {
      userName: st.get('userName'),
      currency: st.get('currency'),
      onboardingCompleted: st.get('onboardingCompleted'),
      emergencyTargetMonths: st.get('emergencyTargetMonths'),
      essentialMonthlyOverrideCents: st.get('essentialMonthlyOverrideCents'),
    }
  })

  handle('onboarding.complete', (input) => {
    const { services } = r()
    const folder = defaultBackupFolder()
    completeOnboarding(services.ctx, services, input, folder)
    if (input.backup.enable && input.backup.password) {
      mkdirSync(folder, { recursive: true })
      void r().backup.runAutoBackupIfDue()
    }
  })

  handle('security.status', () => session.security())
  handle('security.setPassword', async ({ currentPassword, newPassword }) => {
    await session.setPassword(currentPassword, newPassword)
    return session.security()
  })
  handle('security.removePassword', async ({ currentPassword }) => {
    await session.removePassword(currentPassword)
    return session.security()
  })
  handle('security.setPin', ({ pin }) => {
    r().pin.setPin(pin)
    return session.security()
  })
  handle('security.verifyPin', ({ pin }) => r().pin.verify(pin))
  handle('security.setAutoLock', ({ minutes }) => {
    r().pin.setAutoLock(minutes)
    return session.security()
  })

  handle('backup.status', () => r().backup.status())
  handle('backup.chooseFolder', async (_input, { window }) => {
    const options = {
      title: 'Carpeta para las copias de seguridad',
      defaultPath: r().backup.status().folder ?? defaultBackupFolder(),
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[],
    }
    const res = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    const folder = res.filePaths[0]
    if (res.canceled || !folder) return r().backup.status()
    return r().backup.setFolder(folder)
  })
  handle('backup.configure', async (input) => {
    const status = r().backup.configure(input)
    if (status.autoEnabled) await r().backup.runAutoBackupIfDue()
    return r().backup.status()
  })
  handle('backup.createNow', async ({ password, saveAs }, { window }) => {
    const { backup, services } = r()
    const pass = password ?? services.settings.get('backup').password
    if (!pass) throw new AppError('VALIDATION', 'Indica una contraseña para cifrar la copia.')
    const folder = backup.status().folder
    if (!saveAs && folder) return { file: await backup.writeToFolder(folder, pass) }
    const options = {
      title: 'Guardar copia de seguridad',
      defaultPath: join(
        folder ?? app.getPath('documents'),
        `arca-${new Date().toISOString().slice(0, 10)}.${BACKUP_EXTENSION}`,
      ),
      filters: [{ name: 'Copia de Arca', extensions: [BACKUP_EXTENSION] }],
    }
    const res = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options)
    if (res.canceled || !res.filePath) return null
    writeFileSync(res.filePath, await backup.createFile(pass))
    backup.recordSuccess(res.filePath)
    return { file: res.filePath }
  })
  handle('backup.restore', async ({ password }, { window }) => {
    const { backup } = r()
    const options = {
      title: 'Restaurar copia de seguridad',
      defaultPath: backup.status().folder ?? app.getPath('documents'),
      filters: [{ name: 'Copia de Arca', extensions: [BACKUP_EXTENSION] }],
      properties: ['openFile'] as 'openFile'[],
    }
    const res = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    const file = res.filePaths[0]
    if (res.canceled || !file) return null
    await backup.restore(readFileSync(file), password, async () => {
      // Antes de sustituir nada se guarda el estado actual, cifrado con la misma contraseña.
      const safety = join(session.dataDir, 'antes-de-restaurar')
      mkdirSync(safety, { recursive: true })
      writeFileSync(
        join(safety, `arca-${Date.now()}.${BACKUP_EXTENSION}`),
        await backup.createFile(password),
      )
    })
    return { restoredAt: new Date().toISOString() }
  })
}
