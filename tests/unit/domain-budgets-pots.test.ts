import { describe, expect, it } from 'vitest'
import { effectiveBudgets, escalated, evaluateBudget } from '../../src/main/modules/budgets/domain'
import {
  emergencyProgress,
  essentialMonthly,
  projectGoal,
} from '../../src/main/modules/pots/domain'

describe('evaluateBudget', () => {
  it('sin presupuesto', () => {
    expect(evaluateBudget(null, 5000).status).toBe('none')
  })
  it('estados ok, aviso y superado', () => {
    expect(evaluateBudget(10000, 5000)).toEqual({ status: 'ok', percent: 50, remainingCents: 5000 })
    expect(evaluateBudget(10000, 8000).status).toBe('warning')
    expect(evaluateBudget(10000, 10000)).toEqual({
      status: 'warning',
      percent: 100,
      remainingCents: 0,
    })
    expect(evaluateBudget(10000, 10001)).toMatchObject({ status: 'exceeded', remainingCents: -1 })
  })
  it('presupuesto cero', () => {
    expect(evaluateBudget(0, 0).status).toBe('ok')
    expect(evaluateBudget(0, 1).status).toBe('exceeded')
  })
  it('detecta escaladas', () => {
    expect(escalated('ok', 'warning')).toBe(true)
    expect(escalated('warning', 'exceeded')).toBe(true)
    expect(escalated('warning', 'warning')).toBe(false)
    expect(escalated('none', 'ok')).toBe(false)
    expect(escalated('exceeded', 'warning')).toBe(false)
  })
})

describe('effectiveBudgets', () => {
  const rows = [
    { categoryId: 1, month: '2024-01', amountCents: 30000 },
    { categoryId: 1, month: '2024-04', amountCents: 35000 },
    { categoryId: 2, month: '2024-02', amountCents: 10000 },
    { categoryId: 2, month: '2024-03', amountCents: null },
  ]
  it('hereda del último mes anterior', () => {
    const feb = effectiveBudgets(rows, '2024-02')
    expect(feb.get(1)).toEqual({ amountCents: 30000, inherited: true })
    expect(feb.get(2)).toEqual({ amountCents: 10000, inherited: false })
  })
  it('null elimina desde ese mes sin borrar el pasado', () => {
    expect(effectiveBudgets(rows, '2024-03').has(2)).toBe(false)
    expect(effectiveBudgets(rows, '2024-05').get(1)).toEqual({
      amountCents: 35000,
      inherited: true,
    })
    expect(effectiveBudgets(rows, '2023-12').size).toBe(0)
  })
})

describe('fondo de emergencia', () => {
  it('prioriza manual, luego historial, luego presupuestos', () => {
    expect(essentialMonthly(90000, [100000], 50000)).toEqual({ cents: 90000, source: 'manual' })
    expect(essentialMonthly(null, [100000, 0, 80000], 50000)).toEqual({
      cents: 90000,
      source: 'history',
    })
    expect(essentialMonthly(null, [0, 0], 50000)).toEqual({ cents: 50000, source: 'budgets' })
    expect(essentialMonthly(null, [], 0)).toEqual({ cents: 0, source: 'none' })
  })
  it('calcula objetivo, progreso y meses cubiertos', () => {
    expect(emergencyProgress(300000, 100000, 6)).toEqual({
      targetCents: 600000,
      progress: 0.5,
      monthsCovered: 3,
      remainingCents: 300000,
    })
    expect(emergencyProgress(125000, 100000, 6).monthsCovered).toBe(1.2)
    expect(emergencyProgress(700000, 100000, 6)).toMatchObject({ progress: 1, remainingCents: 0 })
    expect(emergencyProgress(1000, 0, 6)).toMatchObject({
      targetCents: 0,
      progress: 0,
      monthsCovered: 0,
    })
  })
})

describe('objetivos de ahorro', () => {
  const base = {
    targetCents: 120000,
    balanceCents: 20000,
    plannedMonthlyCents: 10000,
    recentMonthlyCents: 0,
    targetDate: null,
    today: '2024-01-15',
  }
  it('estima fecha con la aportación planificada', () => {
    const p = projectGoal(base)
    expect(p.remainingCents).toBe(100000)
    expect(p.estimatedDate).toBe('2024-11-15')
    expect(p.progress).toBe(0.167)
    expect(p.onTrack).toBeNull()
  })
  it('usa el ritmo real si no hay plan', () => {
    expect(
      projectGoal({ ...base, plannedMonthlyCents: null, recentMonthlyCents: 25000 }).estimatedDate,
    ).toBe('2024-05-15')
    expect(projectGoal({ ...base, plannedMonthlyCents: null }).estimatedDate).toBeNull()
  })
  it('calcula la aportación necesaria y si va en plazo', () => {
    const p = projectGoal({ ...base, targetDate: '2024-06-30' })
    expect(p.requiredMonthlyCents).toBe(20000)
    expect(p.onTrack).toBe(false)
    expect(projectGoal({ ...base, targetDate: '2024-12-31' }).onTrack).toBe(true)
    expect(projectGoal({ ...base, targetDate: '2023-12-31' }).requiredMonthlyCents).toBe(100000)
  })
  it('marca como completado', () => {
    expect(projectGoal({ ...base, balanceCents: 130000 })).toMatchObject({
      completed: true,
      progress: 1,
      remainingCents: 0,
    })
  })
})
