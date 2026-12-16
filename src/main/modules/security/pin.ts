import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { AppError } from '../../core/errors'
import type { SettingsRepository } from '../settings/repository'

/**
 * PIN del bloqueo de pantalla. Solo oculta la interfaz: NO cifra datos.
 * Se guarda como hash scrypt con sal; se limitan los intentos fallidos.
 */
const N = 2 ** 14
const MAX_ATTEMPTS = 5
const LOCKOUT_MS = 30_000

export function hashPin(pin: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(pin, salt, 32, { N, r: 8, p: 1 })
  return `scrypt$${N}$${salt.toString('base64')}$${hash.toString('base64')}`
}

export function checkPin(pin: string, stored: string): boolean {
  const [scheme, n, salt, hash] = stored.split('$')
  if (scheme !== 'scrypt' || !n || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64')
  const actual = scryptSync(pin, Buffer.from(salt, 'base64'), expected.length, {
    N: Number(n),
    r: 8,
    p: 1,
  })
  return timingSafeEqual(actual, expected)
}

export class PinLock {
  private failures = 0
  private lockedUntil = 0

  constructor(
    private readonly settings: SettingsRepository,
    private readonly now: () => number = Date.now,
  ) {}

  enabled(): boolean {
    return this.settings.get('lock').pinHash !== null
  }

  setPin(pin: string | null): void {
    const lock = this.settings.get('lock')
    this.settings.set('lock', { ...lock, pinHash: pin === null ? null : hashPin(pin) })
  }

  setAutoLock(minutes: number): void {
    this.settings.set('lock', { ...this.settings.get('lock'), autoLockMinutes: minutes })
  }

  verify(pin: string): boolean {
    const stored = this.settings.get('lock').pinHash
    if (stored === null) return true
    if (this.now() < this.lockedUntil) {
      const seconds = Math.ceil((this.lockedUntil - this.now()) / 1000)
      throw new AppError('BUSINESS_RULE', `Demasiados intentos. Espera ${seconds} segundos.`)
    }
    if (checkPin(pin, stored)) {
      this.failures = 0
      return true
    }
    this.failures++
    if (this.failures >= MAX_ATTEMPTS) {
      this.failures = 0
      this.lockedUntil = this.now() + LOCKOUT_MS
    }
    return false
  }
}
