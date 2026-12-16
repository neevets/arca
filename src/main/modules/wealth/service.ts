import type { AccountsRepository } from '../accounts/repository'
import type { DebtsRepository } from '../debts/repository'
import type { PotsRepository } from '../pots/repository'

export interface WealthSnapshot {
  /** Suma de todas las cuentas. */
  assetsCents: number
  /** Suma de las cuentas líquidas (corrientes, efectivo, ahorro…). */
  liquidCents: number
  /** Dinero apartado para el fondo de emergencia y los objetivos. */
  reservedCents: number
  /** Líquido menos reservado: lo que se puede gastar sin tocar los apartados. */
  availableCents: number
  debtCents: number
  /** Activos menos deudas. Los apartados no suman: ya están dentro de las cuentas. */
  netWorthCents: number
}

export class WealthService {
  constructor(
    private readonly accounts: AccountsRepository,
    private readonly pots: PotsRepository,
    private readonly debts: DebtsRepository,
  ) {}

  /** Sin fecha: situación actual, incluidos movimientos con fecha futura ya registrados. */
  snapshot(date = '9999-12-31'): WealthSnapshot {
    const balances = this.accounts.balancesAt(date)
    const assetsCents = balances.reduce((a, b) => a + b.balanceCents, 0)
    const liquidCents = balances.filter((b) => b.isLiquid).reduce((a, b) => a + b.balanceCents, 0)
    const reservedCents = this.pots.totalReserved()
    const debtCents = this.debts.outstandingAt(date)
    return {
      assetsCents,
      liquidCents,
      reservedCents,
      availableCents: liquidCents - reservedCents,
      debtCents,
      netWorthCents: assetsCents - debtCents,
    }
  }
}
