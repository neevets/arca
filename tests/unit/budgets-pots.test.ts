import { describe, expect, it } from 'vitest'
import { account, createTestApp, expense, income } from './helpers'

describe('presupuestos', () => {
  it('compara presupuesto y gasto real, sumando subcategorías en su categoría', () => {
    const app = createTestApp()
    const a = account(app, 'Banco', 500000)
    const food = app.categoryId('Alimentación')
    app.budgets.set(food, '2024-06', 30000)
    expense(app, a.id, 10000, 'Supermercado')
    expense(app, a.id, 5000, 'Alimentación')
    expense(app, a.id, 99999, 'Supermercado', '2024-05-20') // otro mes
    const item = app.budgets.overview('2024-06').items.find((i) => i.categoryId === food)!
    expect(item).toMatchObject({
      budgetCents: 30000,
      spentCents: 15000,
      remainingCents: 15000,
      percent: 50,
      status: 'ok',
      inherited: false,
    })
  })

  it('el presupuesto se repite en meses siguientes hasta que se cambia', () => {
    const app = createTestApp()
    const food = app.categoryId('Alimentación')
    app.budgets.set(food, '2024-03', 30000)
    app.budgets.set(food, '2024-06', 35000)
    const get = (m: string) => app.budgets.overview(m).items.find((i) => i.categoryId === food)!
    expect(get('2024-02').budgetCents).toBeNull()
    expect(get('2024-04')).toMatchObject({ budgetCents: 30000, inherited: true })
    expect(get('2024-07')).toMatchObject({ budgetCents: 35000, inherited: true })
    app.budgets.set(food, '2024-08', null)
    expect(get('2024-09').budgetCents).toBeNull()
    expect(get('2024-07').budgetCents).toBe(35000)
  })

  it('alerta al registrar un gasto que lleva al 80 % o supera el límite', () => {
    const app = createTestApp()
    const a = account(app, 'Banco', 500000)
    app.budgets.set(app.categoryId('Restaurantes y ocio'), '2024-06', 10000)
    expect(expense(app, a.id, 5000, 'Restaurantes y cafeterías').budgetAlerts).toEqual([])
    expect(expense(app, a.id, 3500, 'Restaurantes y cafeterías').budgetAlerts).toEqual([
      { categoryName: 'Restaurantes y ocio', percent: 85, exceeded: false },
    ])
    expect(expense(app, a.id, 1000, 'Restaurantes y cafeterías').budgetAlerts).toEqual([])
    expect(expense(app, a.id, 1000, 'Viajes').budgetAlerts).toEqual([
      { categoryName: 'Restaurantes y ocio', percent: 105, exceeded: true },
    ])
  })

  it('separa gasto esencial y no esencial', () => {
    const app = createTestApp()
    const a = account(app, 'Banco', 500000)
    app.budgets.set(app.categoryId('Vivienda'), '2024-06', 70000)
    app.budgets.set(app.categoryId('Compras'), '2024-06', 10000)
    expense(app, a.id, 70000, 'Alquiler o hipoteca')
    expense(app, a.id, 2000, 'Ropa y calzado')
    expense(app, a.id, 1500, null)
    const o = app.budgets.overview('2024-06')
    expect([o.essentialBudgetCents, o.essentialSpentCents]).toEqual([70000, 70000])
    expect([o.nonEssentialBudgetCents, o.nonEssentialSpentCents]).toEqual([10000, 2000])
    expect(o.unbudgetedSpentCents).toBe(1500)
    expect(o.totalBudgetCents).toBe(80000)
  })

  it('solo permite presupuestos en categorías principales de gasto', () => {
    const app = createTestApp()
    expect(() => app.budgets.set(app.categoryId('Supermercado'), '2024-06', 100)).toThrow(
      /principales/,
    )
    expect(() => app.budgets.set(app.categoryId('Nómina'), '2024-06', 100)).toThrow(/principales/)
  })
})

describe('fondo de emergencia', () => {
  it('reserva dinero sin contarlo dos veces', () => {
    const app = createTestApp()
    const a = account(app, 'Banco', 1000000)
    const fund = app.pots.emergency()
    app.pots.addMovement({
      potId: fund.potId!,
      amountCents: 300000,
      date: '2024-06-01',
      note: null,
    })
    const w = app.wealth.snapshot()
    expect(w.netWorthCents).toBe(1000000)
    expect(w.reservedCents).toBe(300000)
    expect(w.availableCents).toBe(700000)
    expect(app.accounts.get(a.id).balanceCents).toBe(1000000)
  })

  it('no permite reservar más de lo disponible ni retirar más de lo apartado', () => {
    const app = createTestApp()
    account(app, 'Banco', 100000)
    const deposit = account(app, 'Plazo fijo', 500000, 'deposit')
    expect(deposit.isLiquid).toBe(false)
    const potId = app.pots.emergency().potId!
    expect(() =>
      app.pots.addMovement({ potId, amountCents: 100001, date: '2024-06-01', note: null }),
    ).toThrow(/disponibles/)
    app.pots.addMovement({ potId, amountCents: 100000, date: '2024-06-01', note: null })
    expect(() =>
      app.pots.addMovement({ potId, amountCents: 1, date: '2024-06-01', note: null }),
    ).toThrow(/No tienes dinero disponible/)
    expect(() =>
      app.pots.addMovement({ potId, amountCents: -100001, date: '2024-06-02', note: null }),
    ).toThrow(/apartados/)
    app.pots.addMovement({ potId, amountCents: -40000, date: '2024-06-02', note: 'Avería' })
    expect(app.pots.emergency().balanceCents).toBe(60000)
    expect(app.pots.movements(potId)).toHaveLength(2)
  })

  it('calcula el objetivo a partir de gastos esenciales (manual, historial o presupuestos)', () => {
    const app = createTestApp('2024-06-15')
    const a = account(app, 'Banco', 5000000)
    // Sin datos: usa presupuestos esenciales.
    app.budgets.set(app.categoryId('Vivienda'), '2024-06', 80000)
    expect(app.pots.emergency()).toMatchObject({
      essentialSource: 'budgets',
      essentialMonthlyCents: 80000,
      targetCents: 480000,
    })
    // Con historial de los 3 meses anteriores completos.
    expense(app, a.id, 90000, 'Alquiler o hipoteca', '2024-03-05')
    expense(app, a.id, 90000, 'Alquiler o hipoteca', '2024-04-05')
    expense(app, a.id, 120000, 'Electricidad', '2024-05-05')
    expense(app, a.id, 50000, 'Viajes', '2024-05-06') // no esencial
    expense(app, a.id, 999999, 'Alquiler o hipoteca', '2024-06-05') // mes en curso: no cuenta
    expect(app.pots.emergency()).toMatchObject({
      essentialSource: 'history',
      essentialMonthlyCents: 100000,
    })
    // Valor manual y meses configurables.
    const configured = app.pots.configureEmergency({
      targetMonths: 3,
      essentialMonthlyOverrideCents: 150000,
      accountId: a.id,
    })
    expect(configured).toMatchObject({
      essentialSource: 'manual',
      targetCents: 450000,
      accountId: a.id,
      targetMonths: 3,
    })
    app.pots.addMovement({
      potId: configured.potId!,
      amountCents: 225000,
      date: '2024-06-15',
      note: null,
    })
    expect(app.pots.emergency()).toMatchObject({
      progress: 0.5,
      monthsCovered: 1.5,
      remainingCents: 225000,
    })
  })
})

describe('objetivos de ahorro', () => {
  it('crea objetivos, registra aportaciones y estima la fecha', () => {
    const app = createTestApp('2024-06-15')
    account(app, 'Banco', 1000000)
    income(app, app.accounts.list()[0]!.id, 100)
    const goal = app.pots.createGoal({
      name: 'Vacaciones',
      targetCents: 120000,
      targetDate: '2024-12-31',
      plannedMonthlyCents: 20000,
      accountId: null,
      color: 'sky',
      icon: 'plane',
    })
    app.pots.addMovement({ potId: goal.id, amountCents: 20000, date: '2024-06-15', note: null })
    const g = app.pots.goals()[0]!
    expect(g).toMatchObject({
      balanceCents: 20000,
      remainingCents: 100000,
      estimatedDate: '2024-11-15',
      requiredMonthlyCents: 16667,
      onTrack: true,
      completed: false,
    })
    expect(app.wealth.snapshot().availableCents).toBe(1000100 - 20000)
  })

  it('archivar libera el dinero apartado', () => {
    const app = createTestApp()
    account(app, 'Banco', 100000)
    const goal = app.pots.createGoal({
      name: 'Coche',
      targetCents: 500000,
      targetDate: null,
      plannedMonthlyCents: null,
      accountId: null,
      color: 'blue',
      icon: 'car',
    })
    app.pots.addMovement({ potId: goal.id, amountCents: 50000, date: '2024-06-01', note: null })
    expect(app.wealth.snapshot().availableCents).toBe(50000)
    app.pots.setGoalArchived(goal.id, true)
    expect(app.wealth.snapshot().availableCents).toBe(100000)
    expect(app.pots.goals()).toHaveLength(0)
    expect(app.pots.goals(true)[0]).toMatchObject({ archived: true, balanceCents: 0 })
  })

  it('borrar una aportación no puede dejar el apartado en negativo', () => {
    const app = createTestApp()
    account(app, 'Banco', 100000)
    const goal = app.pots.createGoal({
      name: 'X',
      targetCents: 50000,
      targetDate: null,
      plannedMonthlyCents: null,
      accountId: null,
      color: 'blue',
      icon: 'car',
    })
    const add = app.pots.addMovement({
      potId: goal.id,
      amountCents: 30000,
      date: '2024-06-01',
      note: null,
    })
    app.pots.addMovement({ potId: goal.id, amountCents: -20000, date: '2024-06-02', note: null })
    expect(() => app.pots.deleteMovement(add.id)).toThrow(/negativo/)
  })
})
