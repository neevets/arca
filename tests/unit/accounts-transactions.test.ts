import { describe, expect, it } from 'vitest'
import { account, createTestApp, expense, income } from './helpers'

const balance = (app: ReturnType<typeof createTestApp>, id: number) =>
  app.accounts.get(id).balanceCents

describe('cuentas y saldos', () => {
  it('el saldo inicial es un movimiento y el saldo se deriva de los movimientos', () => {
    const app = createTestApp()
    const a = account(app, 'Banco', 100000)
    expect(a.balanceCents).toBe(100000)
    income(app, a.id, 150000)
    expense(app, a.id, 2550, 'Supermercado')
    expect(balance(app, a.id)).toBe(100000 + 150000 - 2550)
  })

  it('no permite borrar cuentas con movimientos, pero sí archivarlas', () => {
    const app = createTestApp()
    const a = account(app, 'Banco', 1000)
    expect(() => app.accounts.delete(a.id)).toThrow(/archivarla/)
    app.accounts.setArchived(a.id, true)
    expect(app.accounts.list().find((x) => x.id === a.id)).toBeUndefined()
    expect(() => expense(app, a.id, 100, null)).toThrow(/archivada/)
    const empty = account(app, 'Vacía')
    app.accounts.delete(empty.id)
    expect(app.accounts.list(true).some((x) => x.id === empty.id)).toBe(false)
  })

  it('rechaza categorías del tipo equivocado', () => {
    const app = createTestApp()
    const a = account(app, 'Banco')
    expect(() =>
      app.transactions.create({
        kind: 'expense',
        accountId: a.id,
        amountCents: 100,
        date: '2024-06-01',
        categoryId: app.categoryId('Nómina'),
        description: '',
        notes: null,
      }),
    ).toThrow(/ingresos/)
  })

  it('editar un gasto recalcula el saldo y permite cambiarlo a ingreso', () => {
    const app = createTestApp()
    const a = account(app, 'Banco', 10000)
    const { transaction } = expense(app, a.id, 3000, 'Supermercado')
    expect(balance(app, a.id)).toBe(7000)
    app.transactions.update(transaction.id, {
      kind: 'expense',
      accountId: a.id,
      amountCents: 4500,
      date: '2024-06-10',
      categoryId: app.categoryId('Supermercado'),
      description: 'x',
      notes: null,
    })
    expect(balance(app, a.id)).toBe(5500)
    app.transactions.update(transaction.id, {
      kind: 'income',
      accountId: a.id,
      amountCents: 4500,
      date: '2024-06-10',
      categoryId: null,
      description: 'x',
      notes: null,
    })
    expect(balance(app, a.id)).toBe(14500)
    app.transactions.delete(transaction.id)
    expect(balance(app, a.id)).toBe(10000)
  })
})

describe('transferencias', () => {
  it('mueven dinero entre cuentas sin cambiar el total ni contar como ingreso o gasto', () => {
    const app = createTestApp()
    const banco = account(app, 'Banco', 100000)
    const efectivo = account(app, 'Efectivo', 2000, 'cash')
    const t = app.transactions.createTransfer({
      fromAccountId: banco.id,
      toAccountId: efectivo.id,
      amountCents: 5000,
      date: '2024-06-05',
      description: '',
      notes: null,
    })
    expect(t.counterpartAccountName).toBe('Efectivo')
    expect(t.description).toBe('Transferencia de Banco a Efectivo')
    expect(balance(app, banco.id)).toBe(95000)
    expect(balance(app, efectivo.id)).toBe(7000)
    expect(app.wealth.snapshot().assetsCents).toBe(102000)

    const summary = app.transactions.list({
      from: '2024-06-01',
      to: '2024-06-30',
      limit: 100,
      offset: 0,
    })
    expect(summary.incomeCents).toBe(0)
    expect(summary.expenseCents).toBe(0)
    expect(app.repos.transactions.monthlyFlows('2024-06-01', '2024-06-30')).toEqual([
      { month: '2024-06', incomeCents: 0, expenseCents: 0 },
    ])
  })

  it('editar y borrar actúa sobre las dos patas a la vez', () => {
    const app = createTestApp()
    const a = account(app, 'A', 10000)
    const b = account(app, 'B', 0)
    const c = account(app, 'C', 0)
    const t = app.transactions.createTransfer({
      fromAccountId: a.id,
      toAccountId: b.id,
      amountCents: 3000,
      date: '2024-06-05',
      description: 'Ahorro',
      notes: null,
    })
    app.transactions.updateTransfer(t.transferId!, {
      fromAccountId: a.id,
      toAccountId: c.id,
      amountCents: 4000,
      date: '2024-06-06',
      description: 'Ahorro',
      notes: null,
    })
    expect([balance(app, a.id), balance(app, b.id), balance(app, c.id)]).toEqual([6000, 0, 4000])
    // Borrar desde la pata de entrada también elimina la de salida.
    const inLeg = app.transactions.list({ accountId: c.id, limit: 10, offset: 0 }).items[0]!
    app.transactions.delete(inLeg.id)
    expect([balance(app, a.id), balance(app, c.id)]).toEqual([10000, 0])
    expect(app.repos.transactions.findByTransferId(t.transferId!)).toHaveLength(0)
  })

  it('es atómica: si una pata falla no queda ninguna', () => {
    const app = createTestApp()
    const a = account(app, 'A', 10000)
    const b = account(app, 'B', 0)
    app.accounts.setArchived(b.id, true)
    expect(() =>
      app.transactions.createTransfer({
        fromAccountId: a.id,
        toAccountId: b.id,
        amountCents: 100,
        date: '2024-06-05',
        description: '',
        notes: null,
      }),
    ).toThrow(/archivada/)
    expect(app.repos.transactions.count()).toBe(1) // solo el saldo inicial

    // Fallo forzado a mitad de la transacción: la primera pata se deshace.
    const original = app.repos.transactions.insert.bind(app.repos.transactions)
    let calls = 0
    app.repos.transactions.insert = (values) => {
      calls++
      if (calls === 2) throw new Error('fallo de disco simulado')
      return original(values)
    }
    app.accounts.setArchived(b.id, false)
    expect(() =>
      app.transactions.createTransfer({
        fromAccountId: a.id,
        toAccountId: b.id,
        amountCents: 100,
        date: '2024-06-05',
        description: '',
        notes: null,
      }),
    ).toThrow(/simulado/)
    expect(app.repos.transactions.count()).toBe(1)
    expect(balance(app, a.id)).toBe(10000)
  })
})

describe('ajustes de saldo', () => {
  it('fijar saldo crea un ajuste con la diferencia y conserva el historial', () => {
    const app = createTestApp()
    const cash = account(app, 'Cartera', 5000, 'cash')
    app.accounts.adjustBalance({
      accountId: cash.id,
      mode: 'set',
      amountCents: 3000,
      reason: 'loss',
      date: '2024-06-02',
      notes: 'Se cayó un billete',
    })
    expect(balance(app, cash.id)).toBe(3000)
    const items = app.transactions.list({ accountId: cash.id, limit: 10, offset: 0 }).items
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      kind: 'adjustment',
      amountCents: -2000,
      adjustmentReason: 'loss',
      notes: 'Se cayó un billete',
    })
  })

  it('ajuste por diferencia y validación de ajuste nulo', () => {
    const app = createTestApp()
    const a = account(app, 'Banco', 5000)
    app.accounts.adjustBalance({
      accountId: a.id,
      mode: 'delta',
      amountCents: 150,
      reason: 'error',
      date: '2024-06-02',
      notes: null,
    })
    expect(balance(app, a.id)).toBe(5150)
    expect(() =>
      app.accounts.adjustBalance({
        accountId: a.id,
        mode: 'set',
        amountCents: 5150,
        reason: 'error',
        date: '2024-06-02',
        notes: null,
      }),
    ).toThrow(/ya es ese/)
  })

  it('los ajustes no cuentan como ingresos ni gastos', () => {
    const app = createTestApp()
    const a = account(app, 'Banco', 5000)
    app.accounts.adjustBalance({
      accountId: a.id,
      mode: 'set',
      amountCents: 0,
      reason: 'theft',
      date: '2024-06-02',
      notes: null,
    })
    const s = app.transactions.list({ from: '2024-06-01', to: '2024-06-30', limit: 10, offset: 0 })
    expect([s.incomeCents, s.expenseCents]).toEqual([0, 0])
  })
})

describe('listado de movimientos', () => {
  it('filtra por categoría (con subcategorías), cuenta, importe y texto', () => {
    const app = createTestApp()
    const a = account(app, 'A', 100000)
    const b = account(app, 'B', 100000)
    expense(app, a.id, 1000, 'Supermercado')
    expense(app, a.id, 5000, 'Alimentación')
    expense(app, b.id, 20000, 'Electricidad')
    app.transactions.create({
      kind: 'expense',
      accountId: b.id,
      amountCents: 700,
      date: '2024-06-11',
      categoryId: null,
      description: 'Café 100% arábica',
      notes: null,
    })

    const food = app.transactions.list({
      categoryId: app.categoryId('Alimentación'),
      limit: 50,
      offset: 0,
    })
    expect(food.total).toBe(2)
    expect(food.expenseCents).toBe(6000)
    expect(
      app.transactions.list({ accountId: b.id, kinds: ['expense'], limit: 50, offset: 0 }).total,
    ).toBe(2)
    expect(
      app.transactions.list({ minCents: 4000, maxCents: 10000, limit: 50, offset: 0 }).total,
    ).toBe(1)
    expect(app.transactions.list({ search: 'electri', limit: 50, offset: 0 }).total).toBe(1)
    // El comodín % se escapa: busca el carácter literal.
    expect(app.transactions.list({ search: '100%', limit: 50, offset: 0 }).total).toBe(1)
    expect(
      app.transactions.list({ search: '%', kinds: ['expense'], limit: 50, offset: 0 }).total,
    ).toBe(1)
    const page = app.transactions.list({ limit: 2, offset: 0 })
    expect(page.items).toHaveLength(2)
    expect(page.total).toBe(6)
  })
})
