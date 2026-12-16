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
