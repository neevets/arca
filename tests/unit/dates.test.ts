import { describe, expect, it } from 'vitest'
import { formatFullDate, formatMonthOf } from '../../src/shared/format'
import {
  addDays,
  addMonthsAnchored,
  addMonthsToMonth,
  diffMonths,
  isISODate,
  monthEnd,
  monthlyEquivalent,
  monthsBetween,
  nextOccurrence,
  occurrencesBetween,
} from '@shared/dates'

describe('dates', () => {
  it('accepts only real dates', () => {
    expect(isISODate('2024-02-29')).toBe(true)
    expect(isISODate('2023-02-29')).toBe(false)
    expect(isISODate('2024-13-01')).toBe(false)
    expect(isISODate('2024-1-01')).toBe(false)
  })
  it('works with months', () => {
    expect(addMonthsToMonth('2024-11', 3)).toBe('2025-02')
    expect(addMonthsToMonth('2024-01', -1)).toBe('2023-12')
    expect(monthEnd('2024-02')).toBe('2024-02-29')
    expect(monthsBetween('2024-11', '2025-02')).toEqual([
      '2024-11',
      '2024-12',
      '2025-01',
      '2025-02',
    ])
    expect(diffMonths('2024-11', '2025-02')).toBe(3)
  })
  it('adds days across a daylight-saving change', () => {
    expect(addDays('2024-03-30', 2)).toBe('2024-04-01')
    expect(addDays('2024-10-26', 2)).toBe('2024-10-28')
  })
  it('clamps to the last day of the month keeping the anchor', () => {
    expect(addMonthsAnchored('2024-01-31', 1)).toBe('2024-02-29')
    const feb = addMonthsAnchored('2024-01-31', 1, 31)
    expect(addMonthsAnchored(feb, 1, 31)).toBe('2024-03-31')
  })
})

describe('recurrences', () => {
  it('computes the next due date', () => {
    expect(nextOccurrence('2024-01-31', 'monthly', 1, 31)).toBe('2024-02-29')
    expect(nextOccurrence('2024-02-29', 'monthly', 1, 31)).toBe('2024-03-31')
    expect(nextOccurrence('2024-01-15', 'quarterly', 1, 15)).toBe('2024-04-15')
    expect(nextOccurrence('2024-02-29', 'yearly', 1, 29)).toBe('2025-02-28')
    expect(nextOccurrence('2024-01-01', 'weekly', 2, 1)).toBe('2024-01-15')
  })
  it('lists due dates in a range with an end date', () => {
    expect(
      occurrencesBetween('2024-01-10', 'monthly', 1, 10, '2024-02-01', '2024-05-31', '2024-04-30'),
    ).toEqual(['2024-02-10', '2024-03-10', '2024-04-10'])
  })
  it('converts to a monthly equivalent', () => {
    expect(monthlyEquivalent(1200, 'yearly', 1)).toBe(100)
    expect(monthlyEquivalent(3000, 'quarterly', 1)).toBe(1000)
    expect(monthlyEquivalent(1000, 'weekly', 1)).toBe(4333)
  })
})

describe('date formatting', () => {
  it('includes the year in dates and estimates that may fall in another year', () => {
    expect(formatFullDate('2027-06-30')).toBe('30 de junio de 2027')
    expect(formatMonthOf('2029-01-27')).toBe('enero de 2029')
  })
})
