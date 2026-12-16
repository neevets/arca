import { formatMoney } from '@shared/money'
import { useUi } from './store'

/** Formateador de dinero con la moneda configurada por la usuaria. */
export function useMoney(): (cents: number, opts?: { signed?: boolean }) => string {
  const currency = useUi((s) => s.currency)
  return (cents, opts) => formatMoney(cents, currency, opts)
}
