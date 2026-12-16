/**
 * Money amounts are integer cents. Floating point is never used to store or
 * operate on amounts; only to display them with Intl.
 */

export const DEFAULT_CURRENCY = 'EUR'
export const LOCALE = 'es-ES'

export const MAX_ABS_CENTS = 999_999_999_999 // ~10 billion euros: far below Number.MAX_SAFE_INTEGER

export function isCents(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= MAX_ABS_CENTS
  )
}

/**
 * Converts the text the user types into cents.
 * Acepta "12", "12,5", "12,50", "1.234,56", "1234.56", "-3,20", "12 €".
 * Returns null when the text is not a valid amount or has more than 2 decimals.
 */
export function parseMoney(input: string): number | null {
  let text = input.trim().replace(/\s|€|eur/gi, '')
  if (text === '') return null

  let negative = false
  if (text.startsWith('-') || text.startsWith('−')) {
    negative = true
    text = text.slice(1)
  } else if (text.startsWith('+')) {
    text = text.slice(1)
  }
  if (!/^[\d.,]+$/.test(text)) return null

  const lastComma = text.lastIndexOf(',')
  const lastDot = text.lastIndexOf('.')
  let integerPart: string
  let decimalPart = ''

  if (lastComma >= 0 && lastDot >= 0) {
    const decimalSep = lastComma > lastDot ? ',' : '.'
    const thousandSep = decimalSep === ',' ? '.' : ','
    const idx = text.lastIndexOf(decimalSep)
    integerPart = text.slice(0, idx)
    decimalPart = text.slice(idx + 1)
    if (integerPart.includes(decimalSep)) return null
    if (!isValidGrouping(integerPart, thousandSep)) return null
    integerPart = integerPart.split(thousandSep).join('')
  } else if (lastComma >= 0) {
    if (text.indexOf(',') !== lastComma) return null
    integerPart = text.slice(0, lastComma)
    decimalPart = text.slice(lastComma + 1)
  } else if (lastDot >= 0) {
    // In es-ES "1.234" is one thousand two hundred thirty-four; "12.5" is read as a decimal.
    if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
      integerPart = text.split('.').join('')
    } else {
      if (text.indexOf('.') !== lastDot) return null
      integerPart = text.slice(0, lastDot)
      decimalPart = text.slice(lastDot + 1)
    }
  } else {
    integerPart = text
  }

  if (integerPart === '') integerPart = '0'
  if (!/^\d+$/.test(integerPart) || !/^\d{0,2}$/.test(decimalPart)) return null

  const cents = Number(integerPart) * 100 + Number(decimalPart.padEnd(2, '0'))
  if (!isCents(cents)) return null
  return negative ? -cents : cents
}

function isValidGrouping(integerPart: string, sep: string): boolean {
  if (!integerPart.includes(sep)) return /^\d*$/.test(integerPart)
  return new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`).test(integerPart)
}

const formatters = new Map<string, Intl.NumberFormat>()

function formatter(currency: string, signDisplay: 'auto' | 'exceptZero'): Intl.NumberFormat {
  const key = `${currency}|${signDisplay}`
  let f = formatters.get(key)
  if (!f) {
    f = new Intl.NumberFormat(LOCALE, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      // es-ES does not group 4-digit numbers ("1234 €"); for amounts "1.234 €" reads better.
      useGrouping: 'always',
      signDisplay,
    })
    formatters.set(key, f)
  }
  return f
}

/** "1.234,56 €". Converting to a decimal number is for display only. */
export function formatMoney(
  cents: number,
  currency: string = DEFAULT_CURRENCY,
  options: { signed?: boolean } = {},
): string {
  return formatter(currency, options.signed ? 'exceptZero' : 'auto').format(cents / 100)
}

/** Value to fill an edit field: 123456 → "1234,56". */
export function centsToInput(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  const euros = Math.floor(abs / 100)
  const rest = abs % 100
  return `${sign}${euros},${rest.toString().padStart(2, '0')}`
}

/** Rounded integer percentage (0-100+), safe against division by zero. */
export function percentOf(part: number, total: number): number {
  if (total <= 0) return 0
  return Math.round((part * 100) / total)
}

/** Ratio in [0, ∞) with 4 decimals of precision, for rates such as the savings rate. */
export function ratio(part: number, total: number): number {
  if (total === 0) return 0
  return Math.round((part / total) * 10_000) / 10_000
}
