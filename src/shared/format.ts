import { LOCALE } from './money'
import type { ISODate, ISOMonth } from './dates'

const dateFmt = new Intl.DateTimeFormat(LOCALE, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})
const longDateFmt = new Intl.DateTimeFormat(LOCALE, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
})
const fullDateFmt = new Intl.DateTimeFormat(LOCALE, {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})
const monthFmt = new Intl.DateTimeFormat(LOCALE, {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})
const shortMonthFmt = new Intl.DateTimeFormat(LOCALE, {
  month: 'short',
  timeZone: 'UTC',
})

function toUTC(date: ISODate): Date {
  return new Date(`${date}T00:00:00Z`)
}

export function formatDate(date: ISODate): string {
  return dateFmt.format(toUTC(date))
}

export function formatLongDate(date: ISODate): string {
  return longDateFmt.format(toUTC(date))
}

/** "30 de junio de 2027": for dates that may fall in another year. */
export function formatFullDate(date: ISODate): string {
  return fullDateFmt.format(toUTC(date))
}

/** "enero de 2029": for estimates where only the month is meaningful. */
export function formatMonthOf(date: ISODate): string {
  return monthFmt.format(toUTC(`${date.slice(0, 7)}-01`))
}

export function formatMonth(month: ISOMonth): string {
  const s = monthFmt.format(toUTC(`${month}-01`))
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function formatShortMonth(month: ISOMonth): string {
  return shortMonthFmt.format(toUTC(`${month}-01`)).replace('.', '')
}

const pctFmt = new Intl.NumberFormat(LOCALE, { style: 'percent', maximumFractionDigits: 1 })

export function formatPercent(ratioValue: number): string {
  return pctFmt.format(ratioValue)
}
