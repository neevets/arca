import { safeStorage } from 'electron'
import type { OsProtector } from './core/crypto/keystore'

/** Protección de la clave con el sistema operativo (DPAPI en Windows, Llavero en macOS). */
export const electronProtector: OsProtector = {
  isAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
  backend: () => {
    if (process.platform === 'win32') return 'dpapi'
    if (process.platform === 'darwin') return 'keychain'
    return safeStorage.getSelectedStorageBackend()
  },
  encrypt: (plain) => safeStorage.encryptStringAsync(plain.toString('base64')),
  decrypt: async (cipher) =>
    Buffer.from((await safeStorage.decryptStringAsync(cipher)).result, 'base64'),
}
