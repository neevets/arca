import { gunzipSync, gzipSync } from 'node:zlib'
import { z } from 'zod'
import { AppError } from '../errors'
import {
  DEFAULT_SCRYPT,
  deriveKey,
  open,
  randomIv,
  randomSalt,
  seal,
  type ScryptParams,
} from './aead'

/**
 * Formato de copia de seguridad:
 *   "ARCABK01" | uint32 BE longitud de cabecera | cabecera JSON | texto cifrado | etiqueta GCM (16)
 * La cabecera va autenticada como AAD: no se puede alterar sin que falle el descifrado.
 */

const MAGIC = Buffer.from('ARCABK01', 'latin1')
const TAG_LENGTH = 16

const headerSchema = z.object({
  format: z.literal(1),
  kdf: z.object({
    name: z.literal('scrypt'),
    N: z.number().int(),
    r: z.number().int(),
    p: z.number().int(),
  }),
  salt: z.string(),
  iv: z.string(),
  createdAt: z.string(),
  appVersion: z.string(),
  schemaVersion: z.number().int(),
})
export type BackupHeader = z.infer<typeof headerSchema>

export const MIN_BACKUP_PASSWORD = 8

export async function encryptBackup(
  payload: Buffer,
  password: string,
  meta: { appVersion: string; schemaVersion: number; createdAt: string },
  kdf: ScryptParams = DEFAULT_SCRYPT,
): Promise<Buffer> {
  if (password.length < MIN_BACKUP_PASSWORD) {
    throw new AppError(
      'VALIDATION',
      `La contraseña de la copia debe tener al menos ${MIN_BACKUP_PASSWORD} caracteres.`,
    )
  }
  const salt = randomSalt()
  const key = await deriveKey(password, salt, kdf)
  const iv = randomIv()
  const header: BackupHeader = {
    format: 1,
    kdf: { name: 'scrypt', ...kdf },
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    ...meta,
  }
  const headerBytes = Buffer.from(JSON.stringify(header), 'utf8')
  const sealed = seal(key, gzipSync(payload), headerBytes, iv)
  const len = Buffer.alloc(4)
  len.writeUInt32BE(headerBytes.length)
  return Buffer.concat([MAGIC, len, headerBytes, sealed.ciphertext, sealed.tag])
}

export function readBackupHeader(file: Buffer): {
  header: BackupHeader
  headerBytes: Buffer
  body: Buffer
} {
  if (
    file.length < MAGIC.length + 4 + TAG_LENGTH ||
    !file.subarray(0, MAGIC.length).equals(MAGIC)
  ) {
    throw new AppError('VALIDATION', 'El archivo no es una copia de seguridad de Arca.')
  }
  const len = file.readUInt32BE(MAGIC.length)
  const start = MAGIC.length + 4
  if (len > 64 * 1024 || start + len + TAG_LENGTH > file.length) {
    throw new AppError('VALIDATION', 'La copia de seguridad está dañada.')
  }
  const headerBytes = file.subarray(start, start + len)
  let header: BackupHeader
  try {
    header = headerSchema.parse(JSON.parse(headerBytes.toString('utf8')))
  } catch {
    throw new AppError('VALIDATION', 'La copia de seguridad está dañada.')
  }
  return { header, headerBytes, body: file.subarray(start + len) }
}

export async function decryptBackup(
  file: Buffer,
  password: string,
): Promise<{ header: BackupHeader; payload: Buffer }> {
  const { header, headerBytes, body } = readBackupHeader(file)
  const key = await deriveKey(password, Buffer.from(header.salt, 'base64'), header.kdf)
  const plain = open(
    key,
    {
      iv: Buffer.from(header.iv, 'base64'),
      ciphertext: body.subarray(0, body.length - TAG_LENGTH),
      tag: body.subarray(body.length - TAG_LENGTH),
    },
    headerBytes,
  )
  return { header, payload: gunzipSync(plain) }
}
