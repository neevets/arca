import type { AccountType, AdjustmentReason } from '@shared/contracts/accounts'
import type { DebtKind } from '@shared/contracts/debts'
import type { BillType, FrequencyName } from '@shared/contracts/recurring'
import type { TransactionKind } from '@shared/contracts/transactions'

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  checking: 'Cuenta bancaria',
  cash: 'Efectivo',
  savings: 'Cuenta de ahorro',
  deposit: 'Depósito',
  other: 'Otra',
}

export const ADJUSTMENT_LABEL: Record<AdjustmentReason, string> = {
  loss: 'Pérdida',
  theft: 'Robo',
  error: 'Corrección de un error',
  other: 'Otro motivo',
}

export const KIND_LABEL: Record<TransactionKind, string> = {
  opening: 'Saldo inicial',
  income: 'Ingreso',
  expense: 'Gasto',
  transfer: 'Transferencia',
  adjustment: 'Ajuste de saldo',
}

export const BILL_TYPE_LABEL: Record<BillType, string> = {
  rent: 'Alquiler o hipoteca',
  electricity: 'Luz',
  water: 'Agua',
  gas: 'Gas',
  internet: 'Internet',
  phone: 'Teléfono',
  transport: 'Transporte',
  insurance: 'Seguro',
  subscription: 'Suscripción',
  other: 'Otro',
}

export const FREQUENCY_LABEL: Record<FrequencyName, string> = {
  weekly: 'Semanal',
  monthly: 'Mensual',
  quarterly: 'Trimestral',
  yearly: 'Anual',
}

export function frequencyText(f: FrequencyName, interval: number): string {
  if (interval === 1) return FREQUENCY_LABEL[f]
  const unit = { weekly: 'semanas', monthly: 'meses', quarterly: 'trimestres', yearly: 'años' }[f]
  return `Cada ${interval} ${unit}`
}

export const DEBT_KIND_LABEL: Record<DebtKind, string> = {
  loan: 'Préstamo',
  mortgage: 'Hipoteca',
  credit_card: 'Tarjeta de crédito',
  personal: 'Préstamo personal (familia, amigos)',
  other: 'Otra deuda',
}
