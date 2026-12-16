import { describe, expect, it } from 'vitest'
import {
  monthlyInterest,
  nextDueDate,
  payoffDate,
  payoffPlan,
  splitPayment,
} from '../../src/main/modules/debts/domain'

describe('deudas', () => {
  it('calcula el interés mensual con TIN en puntos básicos', () => {
    expect(monthlyInterest(1_000_000, 600)).toBe(5000) // 10.000 € al 6 % → 50 €/mes
    expect(monthlyInterest(1_000_000, 0)).toBe(0)
    expect(monthlyInterest(0, 600)).toBe(0)
  })

  it('reparte la cuota entre intereses y capital', () => {
    expect(splitPayment(30000, 1_000_000, 600)).toEqual({
      interestCents: 5000,
      principalCents: 25000,
    })
    expect(splitPayment(3000, 1_000_000, 600)).toEqual({ interestCents: 3000, principalCents: 0 })
  })

  it('simula la amortización francesa', () => {
    // 10.000 € al 6 % con 193,33 €/mes ≈ 60 cuotas (préstamo a 5 años).
    const plan = payoffPlan(1_000_000, 600, 19333)!
    expect(plan.months).toBe(60)
    expect(plan.totalInterestCents).toBeGreaterThan(159_000)
    expect(plan.totalInterestCents).toBeLessThan(160_100)
    expect(payoffPlan(120000, 0, 10000)).toEqual({ months: 12, totalInterestCents: 0 })
    expect(payoffPlan(1_000_000, 600, 5000)).toBeNull() // la cuota no cubre intereses
    expect(payoffPlan(0, 600, 100)).toEqual({ months: 0, totalInterestCents: 0 })
  })

  it('calcula el próximo vencimiento', () => {
    expect(nextDueDate(5, '2024-06-15', null)).toBe('2024-06-05')
    expect(nextDueDate(5, '2024-06-15', '2024-06-04')).toBe('2024-07-05')
    expect(nextDueDate(31, '2024-02-10', '2024-01-31')).toBe('2024-02-29')
    expect(payoffDate('2024-01-31', 3, 31)).toBe('2024-03-31')
  })
})
