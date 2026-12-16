import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { KeyProtection, SecurityStatus, SessionStatus } from '@shared/contracts/system'
import { createCtx } from './core/context'
import { openDatabase, type DbHandle } from './core/db/connection'
import { migrate } from './core/db/migrate'
import { seedCategories } from './core/db/seed'
import {
  newDataKey,
  readKeystore,
  unwrapKey,
  wrapWithOs,
  wrapWithPassword,
  writeKeystore,
  type OsProtector,
} from './core/crypto/keystore'
import { AppError } from './core/errors'
import { BackupService } from './modules/backup/service'
import { PinLock } from './modules/security/pin'
import { createServices, type Services } from './services'

export interface Ready {
  services: Services
  backup: BackupService
  pin: PinLock
}

/**
 * Ciclo de vida de los datos: crea o abre el keystore, descifra la clave y abre la base
 * de datos cifrada. Mientras está bloqueada (contraseña maestra sin introducir) no existe
 * ninguna conexión abierta ni clave en memoria.
 */
export class Session {
  private handle: DbHandle | null = null
  private key: Buffer | null = null
  private ready: Ready | null = null

  constructor(
    readonly dataDir: string,
    private readonly protector: OsProtector,
    private readonly appVersion: string,
    private readonly onReady: (ready: Ready) => void,
  ) {}

  get dbPath(): string {
    return join(this.dataDir, 'arca.db')
  }

  get keystorePath(): string {
    return join(this.dataDir, 'keystore.json')
  }

  async start(): Promise<void> {
    mkdirSync(this.dataDir, { recursive: true })
    const ks = readKeystore(this.keystorePath)
    if (!ks) {
      if (existsSync(this.dbPath)) {
        throw new AppError(
          'INTERNAL',
          'Se ha encontrado una base de datos sin su clave de cifrado. Restaura una copia de seguridad o contacta con soporte.',
        )
      }
      const key = newDataKey()
      writeKeystore(this.keystorePath, await wrapWithOs(key, this.protector))
      this.open(key, true)
      return
    }
    if (ks.mode !== 'password') this.open(await unwrapKey(ks, this.protector), false)
  }

  async unlock(password: string): Promise<void> {
    if (this.ready) return
    const ks = readKeystore(this.keystorePath)
    if (!ks) throw new AppError('INTERNAL', 'No se encuentra la clave de cifrado.')
    this.open(await unwrapKey(ks, this.protector, password), false)
  }

  private open(key: Buffer, fresh: boolean): void {
    const handle = openDatabase(this.dbPath, key)
    migrate(handle.sqlite)
    const ctx = createCtx(handle)
    if (fresh) seedCategories(ctx)
    const services = createServices(ctx)
    services.pots.ensureEmergencyPot()
    this.handle = handle
    this.key = key
    this.ready = {
      services,
      backup: new BackupService(ctx, services.settings, this.appVersion),
      pin: new PinLock(services.settings),
    }
    this.onReady(this.ready)
  }

  requireReady(): Ready {
    if (!this.ready) throw new AppError('LOCKED', 'Introduce tu contraseña para abrir Arca.')
    return this.ready
  }

  protection(): KeyProtection {
    return readKeystore(this.keystorePath)?.mode ?? 'os'
  }

  status(): SessionStatus {
    if (!this.ready) {
      return {
        state: 'locked',
        protection: this.protection(),
        onboardingCompleted: true,
        userName: '',
        pinEnabled: false,
        autoLockMinutes: 0,
      }
    }
    const { services, pin } = this.ready
    return {
      state: 'ready',
      protection: this.protection(),
      onboardingCompleted: services.settings.get('onboardingCompleted'),
      userName: services.settings.get('userName'),
      pinEnabled: pin.enabled(),
      autoLockMinutes: services.settings.get('lock').autoLockMinutes,
    }
  }

  async security(): Promise<SecurityStatus> {
    const { services, pin } = this.requireReady()
    const backend = this.protector.backend()
    return {
      protection: this.protection(),
      osBackend: backend,
      osAvailable: await this.protector.isAvailable(),
      osWeak: backend === 'basic_text' || backend === 'unknown',
      pinEnabled: pin.enabled(),
      autoLockMinutes: services.settings.get('lock').autoLockMinutes,
      dataPath: this.dataDir,
    }
  }

  private async verifyCurrentPassword(password: string | null): Promise<void> {
    const ks = readKeystore(this.keystorePath)
    if (ks?.mode !== 'password') return
    if (!password) throw new AppError('WRONG_PASSWORD', 'Introduce tu contraseña actual.')
    await unwrapKey(ks, this.protector, password)
  }

  /** Activa o cambia la contraseña maestra. Solo se vuelve a envolver la clave de datos. */
  async setPassword(current: string | null, next: string): Promise<void> {
    this.requireReady()
    await this.verifyCurrentPassword(current)
    writeKeystore(this.keystorePath, await wrapWithPassword(this.key as Buffer, next))
  }

  /** Vuelve a la protección del sistema operativo. */
  async removePassword(current: string): Promise<void> {
    this.requireReady()
    await this.verifyCurrentPassword(current)
    writeKeystore(this.keystorePath, await wrapWithOs(this.key as Buffer, this.protector))
  }

  close(): void {
    this.handle?.sqlite.close()
    this.key?.fill(0)
    this.handle = null
    this.key = null
    this.ready = null
  }
}
