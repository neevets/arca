import {
  addMonthsAnchored,
  daysInMonth,
  makeDate,
  monthOf,
  addMonthsToMonth,
  type ISODate,
} from '@shared/dates'

/** Interés de un mes con el TIN anual en puntos básicos (sistema francés). */
export function monthlyInterest(outstandingCents: number, rateBps: number): number {
  if (outstandingCents <= 0 || rateBps <= 0) return 0
  return Math.round((outstandingCents * rateBps) / 10_000 / 12)
}

/** Reparte una cuota entre intereses y capital. */
export function splitPayment(
  amountCents: number,
  outstandingCents: number,
  rateBps: number,
): { interestCents: number; principalCents: number } {
  const interestCents = Math.min(amountCents, monthlyInterest(outstandingCents, rateBps))
  return { interestCents, principalCents: amountCents - interestCents }
}

export interface PayoffPlan {
  months: number
  totalInterestCents: number
}

/**
 * Simula mes a mes la amortización con una cuota fija (redondeo al céntimo cada mes).
 * Devuelve null si la cuota no cubre los intereses: la deuda nunca se terminaría de pagar.
 */
export function payoffPlan(
  outstandingCents: number,
  rateBps: number,
  paymentCents: number,
): PayoffPlan | null {
  if (outstandingCents <= 0) return { months: 0, totalInterestCents: 0 }
  if (paymentCents <= 0) return null
  let balance = outstandingCents
  let totalInterestCents = 0
  for (let month = 1; month <= 1200; month++) {
    const interest = monthlyInterest(balance, rateBps)
    if (paymentCents <= interest) return null
    totalInterestCents += interest
    balance = balance + interest - paymentCents
    if (balance <= 0) return { months: month, totalInterestCents }
  }
  return null
}

/**
 * Próximo vencimiento según el día de cargo. Si ya hay un pago en el mes en curso,
 * el siguiente vencimiento es el del mes que viene.
 */
export function nextDueDate(
  dueDay: number,
  today: ISODate,
  lastPaymentDate: string | null,
): ISODate {
  let month = monthOf(today)
  if (lastPaymentDate !== null && monthOf(lastPaymentDate) >= month) {
    month = addMonthsToMonth(monthOf(lastPaymentDate), 1)
  }
  const [y, m] = month.split('-').map(Number) as [number, number]
  return makeDate(y, m, Math.min(dueDay, daysInMonth(y, m)))
}

export function payoffDate(firstDue: ISODate, months: number, dueDay: number): ISODate | null {
  if (months <= 0) return null
  return addMonthsAnchored(firstDue, months - 1, dueDay)
}
