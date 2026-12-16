import { formatMoney } from '@shared/money'
import { useUi } from './store'

/** Money formatter with the currency the user configured. */
export function useMoney(): (cents: number, opts?: { signed?: boolean }) => string {
  const currency = useUi((s) => s.currency)
  return (cents, opts) => formatMoney(cents, currency, opts)
}
