/**
 * Cantidades monetarias en céntimos enteros. Nunca se usa coma flotante para
 * almacenar ni operar importes; solo para mostrarlos con Intl.
 */

export const DEFAULT_CURRENCY = 'EUR'
export const LOCALE = 'es-ES'

export const MAX_ABS_CENTS = 999_999_999_999 // ~10.000 millones: muy por debajo de Number.MAX_SAFE_INTEGER

export function isCents(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= MAX_ABS_CENTS
  )
}

/**
 * Convierte el texto que escribe la usuaria en céntimos.
 * Acepta "12", "12,5", "12,50", "1.234,56", "1234.56", "-3,20", "12 €".
 * Devuelve null si el texto no es una cantidad válida o tiene más de 2 decimales.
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
    // En es-ES "1.234" son mil doscientos treinta y cuatro; "12.5" se interpreta como decimal.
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
      // es-ES no agrupa los números de 4 cifras ("1234 €"); en importes es más legible "1.234 €".
      useGrouping: 'always',
      signDisplay,
    })
    formatters.set(key, f)
  }
  return f
}

/** "1.234,56 €". El paso a número decimal es solo para mostrar. */
export function formatMoney(
  cents: number,
  currency: string = DEFAULT_CURRENCY,
  options: { signed?: boolean } = {},
): string {
  return formatter(currency, options.signed ? 'exceptZero' : 'auto').format(cents / 100)
}

/** Valor para rellenar un campo de edición: 123456 → "1234,56". */
export function centsToInput(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  const euros = Math.floor(abs / 100)
  const rest = abs % 100
  return `${sign}${euros},${rest.toString().padStart(2, '0')}`
}

/** Porcentaje entero (0-100+) redondeado, seguro ante divisiones por cero. */
export function percentOf(part: number, total: number): number {
  if (total <= 0) return 0
  return Math.round((part * 100) / total)
}

/** Ratio en [0, ∞) con 4 decimales de precisión, para tasas como la de ahorro. */
export function ratio(part: number, total: number): number {
  if (total === 0) return 0
  return Math.round((part / total) * 10_000) / 10_000
}
