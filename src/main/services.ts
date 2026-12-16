import type { Ctx } from './core/context'
import { AccountsRepository } from './modules/accounts/repository'
import { AccountsService } from './modules/accounts/service'
import { BudgetsRepository } from './modules/budgets/repository'
import { BudgetsService } from './modules/budgets/service'
import { CategoriesRepository } from './modules/categories/repository'
import { CategoriesService } from './modules/categories/service'
import { AttachmentsService } from './modules/attachments/service'
import { CsvService } from './modules/csv/service'
import { DashboardService } from './modules/dashboard/service'
import { DebtsRepository } from './modules/debts/repository'
import { DebtsService } from './modules/debts/service'
import { PotsRepository } from './modules/pots/repository'
import { PotsService } from './modules/pots/service'
import { ReportsService } from './modules/reports/service'
import { RecurringRepository } from './modules/recurring/repository'
import { RecurringService } from './modules/recurring/service'
import { SettingsRepository } from './modules/settings/repository'
import { TransactionsRepository } from './modules/transactions/repository'
import { TransactionsService } from './modules/transactions/service'
import { WealthService } from './modules/wealth/service'

/** Composición manual de dependencias: explícita y sin contenedor mágico. */
export function createServices(ctx: Ctx) {
  const settings = new SettingsRepository(ctx)
  const accountsRepo = new AccountsRepository(ctx)
  const categoriesRepo = new CategoriesRepository(ctx)
  const transactionsRepo = new TransactionsRepository(ctx)
  const budgetsRepo = new BudgetsRepository(ctx)
  const potsRepo = new PotsRepository(ctx)
  const debtsRepo = new DebtsRepository(ctx)
  const recurringRepo = new RecurringRepository(ctx)

  const categories = new CategoriesService(ctx, categoriesRepo)
  const accounts = new AccountsService(ctx, accountsRepo, transactionsRepo)
  const budgets = new BudgetsService(budgetsRepo, categories, transactionsRepo)
  const transactions = new TransactionsService(ctx, transactionsRepo, accounts, categories, budgets)
  const wealth = new WealthService(accountsRepo, potsRepo, debtsRepo)
  const pots = new PotsService(
    ctx,
    potsRepo,
    settings,
    wealth,
    categories,
    transactionsRepo,
    budgets,
  )
  const recurring = new RecurringService(ctx, recurringRepo, accounts, categories, transactions)
  const debts = new DebtsService(ctx, debtsRepo, accounts, transactionsRepo)
  const dashboard = new DashboardService(
    ctx,
    accounts,
    categories,
    transactionsRepo,
    budgets,
    pots,
    wealth,
    recurring,
    debts,
    debtsRepo,
  )
  const reports = new ReportsService(transactionsRepo, categories, dashboard)
  const csv = new CsvService(ctx, transactions, transactionsRepo, accounts, categories)
  const attachments = new AttachmentsService(ctx)

  return {
    ctx,
    settings,
    repos: {
      accounts: accountsRepo,
      transactions: transactionsRepo,
      debts: debtsRepo,
      pots: potsRepo,
    },
    categories,
    accounts,
    budgets,
    transactions,
    wealth,
    pots,
    recurring,
    debts,
    dashboard,
    reports,
    csv,
    attachments,
  }
}

export type Services = ReturnType<typeof createServices>
