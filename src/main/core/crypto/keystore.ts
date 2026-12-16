import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import { AppError } from '../errors'
import {
  DEFAULT_SCRYPT,
  deriveKey,
  open,
  randomKey,
  randomSalt,
  seal,
  type ScryptParams,
} from './aead'

/**
 * La base de datos se cifra con una clave aleatoria de 256 bits (la "clave de datos").
 * El keystore guarda esa clave envuelta de una de estas formas:
 *  - os:       cifrada por el sistema operativo (DPAPI en Windows, Llavero en macOS).
 *  - password: cifrada con AES-256-GCM y una clave derivada de la contraseña maestra (scrypt).
 *  - none:     en claro. Solo si el sistema no ofrece protección; la interfaz lo advierte.
 * Cambiar de modo solo vuelve a envolver la clave: la base de datos no se recifra.
 */

export type KeyProtection = 'os' | 'password' | 'none'

/** Abstracción de Electron safeStorage para poder probarla sin Electron. */
export interface OsProtector {
  isAvailable(): Promise<boolean>
  /** Nombre del mecanismo; en Linux "basic_text" indica protección débil. */
  backend(): string
  encrypt(plain: Buffer): Promise<Buffer>
  decrypt(cipher: Buffer): Promise<Buffer>
}

const b64 = z.string().min(1)
const keystoreSchema = z.discriminatedUnion('mode', [
  z.object({ version: z.literal(1), mode: z.literal('os'), wrapped: b64 }),
  z.object({ version: z.literal(1), mode: z.literal('none'), key: b64 }),
  z.object({
    version: z.literal(1),
    mode: z.literal('password'),
    salt: b64,
    iv: b64,
    tag: b64,
    wrapped: b64,
    kdf: z.object({ N: z.number().int(), r: z.number().int(), p: z.number().int() }),
  }),
])
export type KeystoreFile = z.infer<typeof keystoreSchema>

const AAD = Buffer.from('arca-keystore-v1')

export function readKeystore(path: string): KeystoreFile | null {
  if (!existsSync(path)) return null
  return keystoreSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
}

/** Escritura atómica: un corte de luz no deja el keystore a medias. */
export function writeKeystore(path: string, ks: KeystoreFile): void {
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(ks, null, 2), { mode: 0o600 })
  renameSync(tmp, path)
}

export async function wrapWithOs(key: Buffer, protector: OsProtector): Promise<KeystoreFile> {
  if (!(await protector.isAvailable())) {
    return { version: 1, mode: 'none', key: key.toString('base64') }
  }
  return { version: 1, mode: 'os', wrapped: (await protector.encrypt(key)).toString('base64') }
}

export async function wrapWithPassword(
  key: Buffer,
  password: string,
  kdf: ScryptParams = DEFAULT_SCRYPT,
): Promise<KeystoreFile> {
  const salt = randomSalt()
  const kek = await deriveKey(password, salt, kdf)
  const sealed = seal(kek, key, AAD)
  return {
    version: 1,
    mode: 'password',
    salt: salt.toString('base64'),
    iv: sealed.iv.toString('base64'),
    tag: sealed.tag.toString('base64'),
    wrapped: sealed.ciphertext.toString('base64'),
    kdf,
  }
}

export async function unwrapKey(
  ks: KeystoreFile,
  protector: OsProtector,
  password?: string,
): Promise<Buffer> {
  switch (ks.mode) {
    case 'none':
      return Buffer.from(ks.key, 'base64')
    case 'os':
      if (!(await protector.isAvailable())) {
        throw new AppError(
          'INTERNAL',
          'El sistema no permite descifrar la clave de tus datos. Restaura una copia de seguridad.',
        )
      }
      return protector.decrypt(Buffer.from(ks.wrapped, 'base64'))
    case 'password': {
      if (!password) throw new AppError('LOCKED', 'Introduce tu contraseña para abrir Arca.')
      const kek = await deriveKey(password, Buffer.from(ks.salt, 'base64'), ks.kdf)
      return open(
        kek,
        {
          iv: Buffer.from(ks.iv, 'base64'),
          tag: Buffer.from(ks.tag, 'base64'),
          ciphertext: Buffer.from(ks.wrapped, 'base64'),
        },
        AAD,
      )
    }
  }
}

export function newDataKey(): Buffer {
  return randomKey()
}
