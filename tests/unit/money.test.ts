import { describe, expect, it } from 'vitest'
import { centsToInput, formatMoney, parseMoney, percentOf, ratio } from '@shared/money'

describe('parseMoney', () => {
  it.each([
    ['12', 1200],
    ['12,5', 1250],
    ['12,50', 1250],
    ['0,01', 1],
    [',99', 99],
    ['1.234,56', 123456],
    ['1.234', 123400],
    ['1.234.567', 123456700],
    ['1234.56', 123456],
    ['12.5', 1250],
    ['1,234.56', 123456],
    ['-3,20', -320],
    ['  12 € ', 1200],
    ['+7', 700],
    ['0,1', 10],
  ])('"%s" → %i cents', (input, expected) => {
    expect(parseMoney(input)).toBe(expected)
  })

  it.each(['', 'abc', '12,345', '1,2,3', '1.23.4', '12..5', '--1', '1e5', '12,3a'])(
    'rejects "%s"',
    (input) => {
      expect(parseMoney(input)).toBeNull()
    },
  )

  it('avoids floating point errors (0,1 + 0,2)', () => {
    const a = parseMoney('0,1')!
    const b = parseMoney('0,2')!
    expect(a + b).toBe(30)
  })
})

describe('formatMoney', () => {
  it('formats in es-ES with euro', () => {
    expect(formatMoney(123456).replace(/\u00a0/g, ' ')).toBe('1.234,56 €')
    expect(formatMoney(12345678).replace(/\u00a0/g, ' ')).toBe('123.456,78 €')
    expect(formatMoney(-500).replace(/\u00a0/g, ' ')).toBe('-5,00 €')
  })
  it('shows the sign when asked', () => {
    expect(formatMoney(500, 'EUR', { signed: true }).replace(/\u00a0/g, ' ')).toBe('+5,00 €')
  })
})

describe('centsToInput', () => {
  it('turns cents into editable text', () => {
    expect(centsToInput(123456)).toBe('1234,56')
    expect(centsToInput(5)).toBe('0,05')
    expect(centsToInput(-1050)).toBe('-10,50')
    expect(parseMoney(centsToInput(98765))).toBe(98765)
  })
})

describe('percentOf / ratio', () => {
  it('never divides by zero', () => {
    expect(percentOf(10, 0)).toBe(0)
    expect(ratio(10, 0)).toBe(0)
  })
  it('computes percentages', () => {
    expect(percentOf(50, 200)).toBe(25)
    expect(percentOf(250, 200)).toBe(125)
    expect(ratio(1, 3)).toBe(0.3333)
  })
})
