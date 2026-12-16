import type { z } from 'zod'
import { accountsContract } from '../contracts/accounts'
import { budgetsContract } from '../contracts/budgets'
import { categoriesContract } from '../contracts/categories'
import { cloudContract } from '../contracts/cloud'
import { dashboardContract } from '../contracts/dashboard'
import { debtsContract } from '../contracts/debts'
import type { ChannelDef } from '../contracts/define'
import { filesContract } from '../contracts/files'
import { potsContract } from '../contracts/pots'
import { recurringContract } from '../contracts/recurring'
import { reportsContract } from '../contracts/reports'
import { systemContract } from '../contracts/system'
import { transactionsContract } from '../contracts/transactions'
import type { CHANNELS } from './channels'

export const contract = {
  ...systemContract,
  ...cloudContract,
  ...accountsContract,
  ...categoriesContract,
  ...transactionsContract,
  ...budgetsContract,
  ...potsContract,
  ...dashboardContract,
  ...recurringContract,
  ...debtsContract,
  ...reportsContract,
  ...filesContract,
} as const

export type Contract = typeof contract
export type Channel = keyof Contract
export type Input<C extends Channel> = z.input<Contract[C]['input']>
export type ParsedInput<C extends Channel> = z.output<Contract[C]['input']>
export type Output<C extends Channel> =
  Contract[C] extends ChannelDef<z.ZodType, infer O> ? O : never

// The channel list must match the contract exactly.
type Listed = (typeof CHANNELS)[number]
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const _channelsMatch: Exact<Listed, Channel> = true
void _channelsMatch
