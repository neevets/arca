import { describe, expect, it } from 'vitest'
import {
  decryptBackup,
  encryptBackup,
  readBackupHeader,
} from '../../src/main/core/crypto/backup-file'
import {
  newDataKey,
  unwrapKey,
  wrapWithOs,
  wrapWithPassword,
  type OsProtector,
} from '../../src/main/core/crypto/keystore'

const FAST = { N: 2 ** 12, r: 8, p: 1 }
const meta = { appVersion: '0.1.0', schemaVersion: 1, createdAt: '2024-01-01T00:00:00Z' }

const fakeOs = (available = true): OsProtector => ({
  isAvailable: async () => available,
  backend: () => 'test',
  encrypt: async (b) => Buffer.from([...b].map((x) => x ^ 0xaa)),
  decrypt: async (b) => Buffer.from([...b].map((x) => x ^ 0xaa)),
})

describe('keystore', () => {
  it('envuelve y recupera la clave con contraseña', async () => {
    const key = newDataKey()
    const ks = await wrapWithPassword(key, 'correcta horse battery', FAST)
    expect(ks.mode).toBe('password')
    expect(JSON.stringify(ks)).not.toContain(key.toString('base64'))
    expect(await unwrapKey(ks, fakeOs(), 'correcta horse battery')).toEqual(key)
  })

  it('rechaza una contraseña incorrecta', async () => {
    const ks = await wrapWithPassword(newDataKey(), 'buena-contraseña', FAST)
    await expect(unwrapKey(ks, fakeOs(), 'mala-contraseña')).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    })
    await expect(unwrapKey(ks, fakeOs())).rejects.toMatchObject({ code: 'LOCKED' })
  })

  it('usa la protección del sistema si está disponible y si no, modo sin protección', async () => {
    const key = newDataKey()
    const os = await wrapWithOs(key, fakeOs(true))
    expect(os.mode).toBe('os')
    expect(await unwrapKey(os, fakeOs(true))).toEqual(key)
    const none = await wrapWithOs(key, fakeOs(false))
    expect(none.mode).toBe('none')
    expect(await unwrapKey(none, fakeOs(false))).toEqual(key)
  })
})

describe('copias cifradas', () => {
  const payload = Buffer.from(JSON.stringify({ hola: 'mundo', n: [1, 2, 3] }))

  it('cifra y descifra con la contraseña correcta', async () => {
    const file = await encryptBackup(payload, 'contraseña-larga', meta, FAST)
    expect(file.includes(Buffer.from('mundo'))).toBe(false)
    const { header, payload: out } = await decryptBackup(file, 'contraseña-larga')
    expect(out.equals(payload)).toBe(true)
    expect(header.schemaVersion).toBe(1)
  })

  it('falla con contraseña incorrecta', async () => {
    const file = await encryptBackup(payload, 'contraseña-larga', meta, FAST)
    await expect(decryptBackup(file, 'otra-contraseña')).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    })
  })

  it('detecta manipulación de la cabecera o del contenido', async () => {
    const file = await encryptBackup(payload, 'contraseña-larga', meta, FAST)
    const tamperedBody = Buffer.from(file)
    tamperedBody[tamperedBody.length - 20]! ^= 1
    await expect(decryptBackup(tamperedBody, 'contraseña-larga')).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    })
    const { headerBytes } = readBackupHeader(file)
    const idx = file.indexOf(headerBytes)
    const tamperedHeader = Buffer.from(file)
    const pos = tamperedHeader.indexOf(Buffer.from('"0.1.0"'), idx)
    tamperedHeader.write('"0.1.1"', pos)
    await expect(decryptBackup(tamperedHeader, 'contraseña-larga')).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    })
  })

  it('rechaza archivos que no son copias y contraseñas cortas', async () => {
    await expect(decryptBackup(Buffer.from('hola'), 'x')).rejects.toMatchObject({
      code: 'VALIDATION',
    })
    await expect(encryptBackup(payload, 'corta', meta, FAST)).rejects.toMatchObject({
      code: 'VALIDATION',
    })
  })
})
