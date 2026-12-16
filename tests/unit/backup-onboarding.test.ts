import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BackupService } from '../../src/main/modules/backup/service'
import { completeOnboarding } from '../../src/main/modules/onboarding/service'
import { PinLock } from '../../src/main/modules/security/pin'
import { account, createTestApp, expense } from './helpers'

const FAST = { N: 2 ** 12, r: 8, p: 1 }
const dirs: string[] = []
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'arca-bk-'))
  dirs.push(d)
  return d
}
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))

const backupOf = (app: ReturnType<typeof createTestApp>) =>
  new BackupService(app.ctx, app.settings, '0.1.0', FAST)

describe('copias de seguridad', () => {
  it('restaura exactamente los datos de la copia, incluidos adjuntos', async () => {
    const source = createTestApp()
    const a = account(source, 'Banco', 123456)
    const { transaction } = expense(source, a.id, 4321, 'Supermercado')
    source.ctx.sqlite
      .prepare(
        "INSERT INTO attachments (transaction_id, file_name, mime_type, size_bytes, data) VALUES (?, 'ticket.png', 'image/png', 3, ?)",
      )
      .run(transaction.id, Buffer.from([1, 2, 3]))
    source.pots.addMovement({
      potId: source.pots.emergency().potId!,
      amountCents: 10000,
      date: '2024-06-01',
      note: null,
    })
    source.settings.set('userName', 'Carmen')
    const file = await backupOf(source).createFile('contraseña-segura')

    const target = createTestApp()
    account(target, 'Otra cuenta', 999)
    target.settings.set('lock', { pinHash: 'pin-de-este-equipo', autoLockMinutes: 5 })
    await backupOf(target).restore(file, 'contraseña-segura')

    expect(target.accounts.list().map((x) => [x.name, x.balanceCents])).toEqual([
      ['Banco', 123456 - 4321],
    ])
    expect(target.settings.get('userName')).toBe('Carmen')
    expect(target.pots.emergency().balanceCents).toBe(10000)
    const blob = target.ctx.sqlite.prepare('SELECT data FROM attachments').get() as { data: Buffer }
    expect([...blob.data]).toEqual([1, 2, 3])
    // Los ajustes propios del equipo se conservan.
    expect(target.settings.get('lock').pinHash).toBe('pin-de-este-equipo')
    // Los nuevos registros continúan la numeración sin colisiones.
    expect(account(target, 'Nueva').id).toBeGreaterThan(a.id)
  })

  it('con contraseña incorrecta no toca los datos actuales', async () => {
    const source = createTestApp()
    account(source, 'Banco', 100)
    const file = await backupOf(source).createFile('contraseña-segura')
    const target = createTestApp()
    account(target, 'Mía', 500)
    await expect(backupOf(target).restore(file, 'otra-cosa-123')).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    })
    expect(target.accounts.list().map((x) => x.name)).toEqual(['Mía'])
  })

  it('rechaza copias de versiones futuras', async () => {
    const source = createTestApp()
    source.ctx.sqlite.pragma('user_version = 99')
    const file = await backupOf(source).createFile('contraseña-segura')
    const target = createTestApp()
    await expect(backupOf(target).restore(file, 'contraseña-segura')).rejects.toThrow(
      /más reciente/,
    )
  })

  it('copias automáticas según la frecuencia y conservando solo las últimas', async () => {
    const app = createTestApp()
    const folder = tmp()
    writeFileSync(join(folder, 'notas.txt'), 'no tocar')
    const svc = backupOf(app)
    svc.setFolder(folder)
    expect(() =>
      svc.configure({ autoEnabled: true, frequencyDays: 1, keepLast: 2, password: null }),
    ).toThrow(/contraseña/)
    svc.configure({
      autoEnabled: true,
      frequencyDays: 1,
      keepLast: 2,
      password: 'contraseña-segura',
    })
    const t0 = new Date('2024-06-01T10:00:00Z')
    expect(await svc.runAutoBackupIfDue(t0)).not.toBeNull()
    expect(await svc.runAutoBackupIfDue(new Date('2024-06-01T20:00:00Z'))).toBeNull()
    await svc.runAutoBackupIfDue(new Date('2024-06-02T11:00:00Z'))
    await svc.runAutoBackupIfDue(new Date('2024-06-03T12:00:00Z'))
    const files = readdirSync(folder).sort()
    expect(files).toEqual([
      'arca-2024-06-02-110000.arcabackup',
      'arca-2024-06-03-120000.arcabackup',
      'notas.txt',
    ])
    expect(svc.status()).toMatchObject({ lastError: null, hasStoredPassword: true })
  })

  it('registra el error si la carpeta no es accesible', async () => {
    const app = createTestApp()
    const svc = backupOf(app)
    const file = join(tmp(), 'soy-un-fichero')
    writeFileSync(file, 'x')
    svc.setFolder(join(file, 'sub'))
    svc.configure({
      autoEnabled: true,
      frequencyDays: 1,
      keepLast: 2,
      password: 'contraseña-segura',
    })
    expect(await svc.runAutoBackupIfDue()).toBeNull()
    expect(svc.status().lastError).toMatch(/No se pudo crear/)
  })
})

describe('PIN de bloqueo', () => {
  it('verifica el PIN y limita los intentos', () => {
    const app = createTestApp()
    let now = 0
    const lock = new PinLock(app.settings, () => now)
    expect(lock.verify('0000')).toBe(true) // sin PIN configurado
    lock.setPin('2468')
    expect(app.settings.get('lock').pinHash).not.toContain('2468')
    expect(lock.verify('2468')).toBe(true)
    for (let i = 0; i < 5; i++) expect(lock.verify('1111')).toBe(false)
    expect(() => lock.verify('2468')).toThrow(/Espera 30 segundos/)
    now = 31_000
    expect(lock.verify('2468')).toBe(true)
  })
})

describe('onboarding', () => {
  it('aplica todos los pasos en una transacción', () => {
    const app = createTestApp('2024-06-15')
    completeOnboarding(
      app.ctx,
      app,
      {
        userName: 'Carmen',
        currency: 'EUR',
        accounts: [
          { name: 'Cuenta nómina', type: 'checking', balanceCents: 250000 },
          { name: 'Cartera', type: 'cash', balanceCents: 8000 },
        ],
        income: { name: 'Nómina', amountCents: 180000, dayOfMonth: 28 },
        essentialExpenses: [
          { categoryKey: 'housing', amountCents: 75000 },
          { categoryKey: 'food', amountCents: 30000 },
        ],
        savingsGoal: { name: 'Vacaciones', targetCents: 150000, targetDate: null },
        emergencyFund: { targetMonths: 4, currentCents: 50000 },
        backup: { enable: true, password: 'contraseña-segura' },
      },
      '/copias',
    )

    expect(app.settings.get('onboardingCompleted')).toBe(true)
    expect(app.accounts.list().map((a) => a.balanceCents)).toEqual([250000, 8000])
    expect(app.recurring.list()[0]).toMatchObject({
      kind: 'income',
      amountCents: 180000,
      nextDueDate: '2024-06-28',
    })
    expect(app.budgets.overview('2024-06').essentialBudgetCents).toBe(105000)
    expect(app.pots.goals()[0]!.name).toBe('Vacaciones')
    expect(app.pots.emergency()).toMatchObject({
      targetMonths: 4,
      balanceCents: 50000,
      essentialMonthlyCents: 105000,
      targetCents: 420000,
    })
    expect(app.settings.get('backup')).toMatchObject({ autoEnabled: true, folder: '/copias' })
  })

  it('todo omitido sigue completando el asistente', () => {
    const app = createTestApp()
    completeOnboarding(
      app.ctx,
      app,
      {
        userName: '',
        currency: 'EUR',
        accounts: [],
        income: null,
        essentialExpenses: [],
        savingsGoal: null,
        emergencyFund: null,
        backup: { enable: false, password: null },
      },
      '/x',
    )
    expect(app.settings.get('onboardingCompleted')).toBe(true)
    expect(app.accounts.list()).toEqual([])
  })

  it('si un paso falla no se aplica nada', () => {
    const app = createTestApp()
    expect(() =>
      completeOnboarding(
        app.ctx,
        app,
        {
          userName: 'X',
          currency: 'EUR',
          accounts: [{ name: 'Banco', type: 'checking', balanceCents: 1000 }],
          income: null,
          essentialExpenses: [],
          savingsGoal: null,
          emergencyFund: { targetMonths: 6, currentCents: 5000 },
          backup: { enable: false, password: null },
        },
        '/x',
      ),
    ).toThrow(/disponibles/)
    expect(app.accounts.list()).toEqual([])
    expect(app.settings.get('onboardingCompleted')).toBe(false)
  })
})
