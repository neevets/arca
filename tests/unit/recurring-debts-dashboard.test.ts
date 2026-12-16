import { describe, expect, it } from 'vitest'
import { account, createTestApp, expense, income } from './helpers'

const bill = (
  app: ReturnType<typeof createTestApp>,
  accountId: number,
  over: Partial<Parameters<typeof app.recurring.create>[0]> = {},
) =>
  app.recurring.create({
    name: 'Luz',
    kind: 'expense',
    amountCents: 6000,
    accountId,
    categoryId: app.categoryId('Electricidad'),
    frequency: 'monthly',
    interval: 1,
    startDate: '2024-04-30',
    endDate: null,
    isBill: true,
    billType: 'electricity',
    autoRegister: false,
    notes: null,
    ...over,
  })

describe('recurrencias y facturas', () => {
  it('registra automáticamente los vencimientos atrasados una sola vez', () => {
    const app = createTestApp('2024-06-15')
    const a = account(app, 'Banco', 100000)
    const r = bill(app, a.id, { autoRegister: true, startDate: '2024-03-31' })
    // 31/3, 30/4, 31/5 → registrados; 30/6 aún no.
    expect(app.accounts.get(a.id).balanceCents).toBe(100000 - 3 * 6000)
    expect(app.recurring.list()[0]!.nextDueDate).toBe('2024-06-30')
    expect(app.recurring.processDue()).toBe(0) // idempotente
    app.setToday('2024-07-31')
    expect(app.recurring.processDue()).toBe(2)
    const dates = app.transactions
      .list({ limit: 50, offset: 0, kinds: ['expense'] })
      .items.map((t) => t.date)
    expect(dates).toEqual(['2024-07-31', '2024-06-30', '2024-05-31', '2024-04-30', '2024-03-31'])
    expect(
      app.transactions.get(app.transactions.list({ limit: 1, offset: 0 }).items[0]!.id).recurringId,
    ).toBe(r.id)
  })

  it('respeta la fecha de fin', () => {
    const app = createTestApp('2024-12-31')
    const a = account(app, 'Banco', 100000)
    bill(app, a.id, { autoRegister: true, startDate: '2024-01-10', endDate: '2024-03-10' })
    expect(app.transactions.list({ kinds: ['expense'], limit: 50, offset: 0 }).total).toBe(3)
    expect(app.recurring.list()[0]!.finished).toBe(true)
  })

  it('las facturas manuales quedan pendientes y se pueden pagar con otro importe u omitir', () => {
    const app = createTestApp('2024-06-15')
    const a = account(app, 'Banco', 100000)
    const r = bill(app, a.id, { startDate: '2024-06-10' })
    expect(app.recurring.list()[0]!.overdue).toBe(true)
    app.recurring.registerNext(r.id, { amountCents: 7350 })
    expect(app.accounts.get(a.id).balanceCents).toBe(100000 - 7350)
    expect(app.recurring.list()[0]).toMatchObject({ nextDueDate: '2024-07-10', overdue: false })
    app.recurring.skipNext(r.id)
    expect(app.recurring.list()[0]!.nextDueDate).toBe('2024-08-10')
  })

  it('calendario y previsión del mes', () => {
    const app = createTestApp('2024-06-15')
    const a = account(app, 'Banco', 100000)
    const luz = bill(app, a.id, { startDate: '2024-06-05' })
    bill(app, a.id, {
      name: 'Netflix',
      amountCents: 1299,
      billType: 'subscription',
      startDate: '2024-06-20',
      categoryId: app.categoryId('Suscripciones'),
    })
    bill(app, a.id, {
      name: 'Seguro coche',
      amountCents: 36000,
      billType: 'insurance',
      frequency: 'yearly',
      startDate: '2024-09-01',
      categoryId: app.categoryId('Seguros'),
    })
    app.recurring.registerNext(luz.id)
    const f = app.recurring.forecast('2024-06')
    expect(f.entries.map((e) => [e.name, e.date, e.status])).toEqual([
      ['Luz', '2024-06-05', 'paid'],
      ['Netflix', '2024-06-20', 'pending'],
    ])
    expect(f.paidExpenseCents).toBe(6000)
    expect(f.pendingExpenseCents).toBe(1299)
    expect(f.monthlyBillsCents).toBe(6000 + 1299 + 3000)
    expect(app.recurring.forecast('2024-09').entries.map((e) => e.name)).toEqual([
      'Seguro coche',
      'Luz',
      'Netflix',
    ])
  })

  it('una factura no puede ser un ingreso', () => {
    const app = createTestApp()
    const a = account(app, 'Banco')
    expect(() => bill(app, a.id, { kind: 'income', categoryId: null })).toThrow(/gasto/)
  })
})

describe('deudas', () => {
  const loan = (app: ReturnType<typeof createTestApp>, accountId: number | null = null) =>
    app.debts.create({
      name: 'Préstamo coche',
      lender: 'Banco',
      kind: 'loan',
      initialBalanceCents: 1_000_000,
      interestRateBps: 600,
      monthlyPaymentCents: 19333,
      startDate: '2024-01-01',
      dueDay: 5,
      accountId,
      notes: null,
    })

  it('calcula capital pendiente, intereses y plazo restante', () => {
    const app = createTestApp('2024-06-15')
    const d = loan(app)
    expect(d).toMatchObject({
      outstandingCents: 1_000_000,
      monthlyInterestCents: 5000,
      remainingMonths: 60,
      nextDueDate: '2024-06-05',
      overdue: true,
      paymentTooLow: false,
    })
    expect(d.payoffDate).toBe('2029-05-05')
  })

  it('registra pagos repartiendo intereses y capital, y el gasto en la cuenta', () => {
    const app = createTestApp('2024-06-15')
    const a = account(app, 'Banco', 500000)
    const d = loan(app, a.id)
    const p = app.debts.addPayment({
      debtId: d.id,
      date: '2024-06-05',
      amountCents: 19333,
      interestCents: null,
      accountId: a.id,
    })
    expect(p).toMatchObject({ interestCents: 5000, principalCents: 14333 })
    expect(app.accounts.get(a.id).balanceCents).toBe(500000 - 19333)
    const after = app.debts.get(d.id)
    expect(after).toMatchObject({
      outstandingCents: 1_000_000 - 14333,
      nextDueDate: '2024-07-05',
      overdue: false,
    })
    // Patrimonio: baja solo por los intereses.
    expect(app.wealth.snapshot().netWorthCents).toBe(500000 - 19333 - (1_000_000 - 14333))
    // El gasto generado no se puede editar desde Movimientos.
    expect(() => app.transactions.delete(p.transactionId!)).toThrow(/Deudas/)
    app.debts.deletePayment(p.id)
    expect(app.accounts.get(a.id).balanceCents).toBe(500000)
    expect(app.debts.get(d.id).outstandingCents).toBe(1_000_000)
  })

  it('no permite amortizar más de lo pendiente y marca la deuda como pagada', () => {
    const app = createTestApp('2024-06-15')
    const d = app.debts.create({
      name: 'Amiga',
      lender: null,
      kind: 'personal',
      initialBalanceCents: 30000,
      interestRateBps: 0,
      monthlyPaymentCents: 10000,
      startDate: '2024-06-01',
      dueDay: 1,
      accountId: null,
      notes: null,
    })
    expect(() =>
      app.debts.addPayment({
        debtId: d.id,
        date: '2024-06-10',
        amountCents: 30001,
        interestCents: null,
        accountId: null,
      }),
    ).toThrow(/pendiente/)
    app.debts.addPayment({
      debtId: d.id,
      date: '2024-06-10',
      amountCents: 30000,
      interestCents: null,
      accountId: null,
    })
    expect(app.debts.get(d.id)).toMatchObject({
      paidOff: true,
      outstandingCents: 0,
      nextDueDate: null,
      progress: 1,
    })
    expect(() =>
      app.debts.addPayment({
        debtId: d.id,
        date: '2024-06-11',
        amountCents: 1,
        interestCents: null,
        accountId: null,
      }),
    ).toThrow(/pagada/)
  })

  it('avisa si la cuota no cubre los intereses', () => {
    const app = createTestApp()
    const d = app.debts.create({
      name: 'Tarjeta',
      lender: null,
      kind: 'credit_card',
      initialBalanceCents: 1_000_000,
      interestRateBps: 2400,
      monthlyPaymentCents: 15000,
      startDate: '2024-01-01',
      dueDay: 1,
      accountId: null,
      notes: null,
    })
    expect(d).toMatchObject({ paymentTooLow: true, remainingMonths: null })
  })
})

describe('dashboard', () => {
  it('resume patrimonio, disponible, flujo mensual y tasa de ahorro', () => {
    const app = createTestApp('2024-06-15')
    const a = account(app, 'Banco', 200000)
    const cash = account(app, 'Efectivo', 10000, 'cash')
    account(app, 'Plazo fijo', 500000, 'deposit')
    income(app, a.id, 250000, '2024-06-01')
    expense(app, a.id, 80000, 'Alquiler o hipoteca', '2024-06-02')
    expense(app, cash.id, 5000, 'Supermercado', '2024-06-03')
    expense(app, a.id, 15000, 'Restaurantes y cafeterías', '2024-06-04')
    app.pots.addMovement({
      potId: app.pots.emergency().potId!,
      amountCents: 100000,
      date: '2024-06-05',
      note: null,
    })
    app.debts.create({
      name: 'Préstamo',
      lender: null,
      kind: 'loan',
      initialBalanceCents: 300000,
      interestRateBps: 0,
      monthlyPaymentCents: 10000,
      startDate: '2024-01-01',
      dueDay: 20,
      accountId: null,
      notes: null,
    })

    const d = app.dashboard.summary('2024-06')
    const assets = 200000 + 10000 + 500000 + 250000 - 80000 - 5000 - 15000
    expect(d.netWorthCents).toBe(assets - 300000)
    expect(d.liquidCents).toBe(assets - 500000)
    expect(d.availableCents).toBe(assets - 500000 - 100000)
    expect(d.reservedCents).toBe(100000)
    expect([d.monthIncomeCents, d.monthExpenseCents, d.savingCapacityCents]).toEqual([
      250000, 100000, 150000,
    ])
    expect(d.savingsRate).toBe(0.6)
    expect(d.expensesByCategory.map((e) => [e.name, e.amountCents])).toEqual([
      ['Vivienda', 80000],
      ['Restaurantes y ocio', 15000],
      ['Alimentación', 5000],
    ])
    expect(d.upcoming).toEqual([
      {
        source: 'debt',
        sourceId: 1,
        name: 'Préstamo',
        dueDate: '2024-06-20',
        amountCents: 10000,
        overdue: false,
      },
    ])
    expect(d.monthComparison).toHaveLength(6)
    expect(d.netWorthHistory).toHaveLength(12)
    expect(d.netWorthHistory.at(-1)!.netWorthCents).toBe(d.netWorthCents)
    // Enero: saldos iniciales menos la deuda registrada ese mes.
    expect(d.netWorthHistory.find((h) => h.month === '2024-01')!.netWorthCents).toBe(
      710000 - 300000,
    )
    expect(d.netWorthHistory.find((h) => h.month === '2023-12')!.netWorthCents).toBe(0)
  })

  it('marca exceso de reservas si se gasta dinero apartado', () => {
    const app = createTestApp('2024-06-15')
    const a = account(app, 'Banco', 100000)
    app.pots.addMovement({
      potId: app.pots.emergency().potId!,
      amountCents: 80000,
      date: '2024-06-01',
      note: null,
    })
    expense(app, a.id, 50000, 'Viajes')
    const d = app.dashboard.summary('2024-06')
    expect(d.availableCents).toBe(-30000)
    expect(d.overReserved).toBe(true)
  })
})
