/**
 * Fechas como texto ISO local "YYYY-MM-DD" y meses como "YYYY-MM".
 * Los cálculos se hacen en UTC para evitar desfases por horario de verano.
 */

export type ISODate = string
export type ISOMonth = string

export const ISO_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
export const ISO_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

export function isISODate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false
  const [y, m, d] = splitDate(value)
  return d <= daysInMonth(y, m)
}

export function isISOMonth(value: string): boolean {
  return ISO_MONTH_RE.test(value)
}

function pad(n: number, width = 2): string {
  return n.toString().padStart(width, '0')
}

function splitDate(date: ISODate): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number)
  return [y ?? 0, m ?? 1, d ?? 1]
}

function splitMonth(month: ISOMonth): [number, number] {
  const [y, m] = month.split('-').map(Number)
  return [y ?? 0, m ?? 1]
}

export function makeDate(year: number, month: number, day: number): ISODate {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

export function todayISO(now: Date = new Date()): ISODate {
  return makeDate(now.getFullYear(), now.getMonth() + 1, now.getDate())
}

export function monthOf(date: ISODate): ISOMonth {
  return date.slice(0, 7)
}

export function currentMonth(now: Date = new Date()): ISOMonth {
  return monthOf(todayISO(now))
}

export function addMonthsToMonth(month: ISOMonth, n: number): ISOMonth {
  const [y, m] = splitMonth(month)
  const total = y * 12 + (m - 1) + n
  return `${pad(Math.floor(total / 12), 4)}-${pad((total % 12) + 1)}`
}

export function monthStart(month: ISOMonth): ISODate {
  return `${month}-01`
}

export function monthEnd(month: ISOMonth): ISODate {
  const [y, m] = splitMonth(month)
  return makeDate(y, m, daysInMonth(y, m))
}

/** Meses consecutivos desde `from` hasta `to`, ambos incluidos. */
export function monthsBetween(from: ISOMonth, to: ISOMonth): ISOMonth[] {
  const out: ISOMonth[] = []
  for (let m = from; m <= to; m = addMonthsToMonth(m, 1)) out.push(m)
  return out
}

export function addDays(date: ISODate, n: number): ISODate {
  const [y, m, d] = splitDate(date)
  const dt = new Date(Date.UTC(y, m - 1, d + n))
  return makeDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate())
}

/** Suma meses conservando el día de anclaje y recortando al último día del mes. */
export function addMonthsAnchored(date: ISODate, n: number, anchorDay?: number): ISODate {
  const [y, m, d] = splitDate(date)
  const target = addMonthsToMonth(`${pad(y, 4)}-${pad(m)}`, n)
  const [ty, tm] = splitMonth(target)
  return makeDate(ty, tm, Math.min(anchorDay ?? d, daysInMonth(ty, tm)))
}

export function dayOfMonth(date: ISODate): number {
  return splitDate(date)[2]
}

export function diffDays(from: ISODate, to: ISODate): number {
  const [y1, m1, d1] = splitDate(from)
  const [y2, m2, d2] = splitDate(to)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000)
}

/** Número de meses naturales entre dos meses (to - from). */
export function diffMonths(from: ISOMonth, to: ISOMonth): number {
  const [y1, m1] = splitMonth(from)
  const [y2, m2] = splitMonth(to)
  return (y2 - y1) * 12 + (m2 - m1)
}

export type Frequency = 'weekly' | 'monthly' | 'quarterly' | 'yearly'

/** Siguiente vencimiento de una recurrencia anclada al día de inicio. */
export function nextOccurrence(
  date: ISODate,
  frequency: Frequency,
  interval: number,
  anchorDay: number,
): ISODate {
  switch (frequency) {
    case 'weekly':
      return addDays(date, 7 * interval)
    case 'monthly':
      return addMonthsAnchored(date, interval, anchorDay)
    case 'quarterly':
      return addMonthsAnchored(date, 3 * interval, anchorDay)
    case 'yearly':
      return addMonthsAnchored(date, 12 * interval, anchorDay)
  }
}

/** Vencimientos de una recurrencia dentro de [from, to], empezando en `next`. */
export function occurrencesBetween(
  next: ISODate,
  frequency: Frequency,
  interval: number,
  anchorDay: number,
  from: ISODate,
  to: ISODate,
  endDate: ISODate | null = null,
  limit = 500,
): ISODate[] {
  const out: ISODate[] = []
  let cursor = next
  while (cursor <= to && out.length < limit) {
    if (endDate !== null && cursor > endDate) break
    if (cursor >= from) out.push(cursor)
    cursor = nextOccurrence(cursor, frequency, interval, anchorDay)
  }
  return out
}

/** Equivalente mensual de un importe recurrente (para previsiones). */
export function monthlyEquivalent(amount: number, frequency: Frequency, interval: number): number {
  switch (frequency) {
    case 'weekly':
      return Math.round((amount * 52) / (12 * interval))
    case 'monthly':
      return Math.round(amount / interval)
    case 'quarterly':
      return Math.round(amount / (3 * interval))
    case 'yearly':
      return Math.round(amount / (12 * interval))
  }
}
