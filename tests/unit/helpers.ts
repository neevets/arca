import { openDatabase } from '../../src/main/core/db/connection'
import { migrate } from '../../src/main/core/db/migrate'
import { seedCategories } from '../../src/main/core/db/seed'
import { createCtx } from '../../src/main/core/context'
import { createServices, type Services } from '../../src/main/services'

export interface TestApp extends Services {
  setToday(date: string): void
  categoryId(name: string): number
}

/** App completa sobre SQLite en memoria con fecha controlable. */
export function createTestApp(today = '2024-06-15'): TestApp {
  let now = today
  const handle = openDatabase(':memory:')
  migrate(handle.sqlite)
  const ctx = createCtx(handle, () => now)
  seedCategories(ctx)
  const services = createServices(ctx)
  return {
    ...services,
    setToday: (d) => {
      now = d
    },
    categoryId: (name) => {
      const c = services.categories.list(true).find((x) => x.name === name)
      if (!c) throw new Error(`Categoría no encontrada: ${name}`)
      return c.id
    },
  }
}

export function account(
  app: TestApp,
  name: string,
  openingBalanceCents = 0,
  type: 'checking' | 'cash' | 'savings' | 'deposit' | 'other' = 'checking',
) {
  return app.accounts.create({
    name,
    type,
    isLiquid: type !== 'deposit',
    color: 'blue',
    openingBalanceCents,
    openingDate: '2024-01-01',
  })
}

export function expense(
  app: TestApp,
  accountId: number,
  amountCents: number,
  categoryName: string | null,
  date = '2024-06-10',
) {
  return app.transactions.create({
    kind: 'expense',
    accountId,
    amountCents,
    date,
    categoryId: categoryName ? app.categoryId(categoryName) : null,
    description: 'Gasto',
    notes: null,
  })
}

export function income(app: TestApp, accountId: number, amountCents: number, date = '2024-06-01') {
  return app.transactions.create({
    kind: 'income',
    accountId,
    amountCents,
    date,
    categoryId: app.categoryId('Nómina'),
    description: 'Nómina',
    notes: null,
  })
}
