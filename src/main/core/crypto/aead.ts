import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { AppError } from '../errors'

/**
 * Primitivas criptográficas consolidadas de node:crypto (OpenSSL):
 * scrypt para derivar claves de contraseñas y AES-256-GCM para cifrado autenticado.
 * No hay ningún algoritmo propio.
 */

export interface ScryptParams {
  N: number
  r: number
  p: number
}

/** ~128 MiB y unos cientos de ms: coste razonable para una app de escritorio. */
export const DEFAULT_SCRYPT: ScryptParams = { N: 2 ** 17, r: 8, p: 1 }

export function deriveKey(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password.normalize('NFC'),
      salt,
      32,
      { ...params, maxmem: 256 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    )
  })
}

export interface Sealed {
  iv: Buffer
  ciphertext: Buffer
  tag: Buffer
}

export function randomIv(): Buffer {
  return randomBytes(12)
}

/** Cifra con AES-256-GCM. El IV debe ser único por clave: por defecto, aleatorio de 96 bits. */
export function seal(
  key: Buffer,
  plaintext: Buffer,
  aad?: Buffer,
  iv: Buffer = randomIv(),
): Sealed {
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  if (aad) cipher.setAAD(aad)
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  return { iv, ciphertext, tag: cipher.getAuthTag() }
}

export function open(key: Buffer, sealed: Sealed, aad?: Buffer): Buffer {
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, sealed.iv)
    if (aad) decipher.setAAD(aad)
    decipher.setAuthTag(sealed.tag)
    return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()])
  } catch {
    throw new AppError('WRONG_PASSWORD', 'La contraseña no es correcta o el archivo está dañado.')
  }
}

export function randomKey(): Buffer {
  return randomBytes(32)
}

export function randomSalt(): Buffer {
  return randomBytes(16)
}
