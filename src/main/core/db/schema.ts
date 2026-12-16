import { sql } from 'drizzle-orm'
import {
  blob,
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core'

const timestamp = (name: string) =>
  text(name)
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`)

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
})

export const accounts = sqliteTable(
  'accounts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    type: text('type', { enum: ['checking', 'cash', 'savings', 'deposit', 'other'] }).notNull(),
    isLiquid: integer('is_liquid', { mode: 'boolean' }).notNull().default(true),
    color: text('color').notNull().default('slate'),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: text('archived_at'),
    createdAt: timestamp('created_at'),
  },
  (t) => [
    check('accounts_type_ck', sql`${t.type} IN ('checking','cash','savings','deposit','other')`),
    check('accounts_name_ck', sql`length(trim(${t.name})) > 0`),
  ],
)

export const categories = sqliteTable(
  'categories',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['income', 'expense'] }).notNull(),
    parentId: integer('parent_id').references((): AnySQLiteColumn => categories.id, {
      onDelete: 'restrict',
    }),
    isEssential: integer('is_essential', { mode: 'boolean' }).notNull().default(false),
    color: text('color').notNull().default('slate'),
    icon: text('icon').notNull().default('tag'),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: text('archived_at'),
    /** Identificador estable de las categorías predeterminadas (no cambia al renombrar). */
    systemKey: text('system_key'),
  },
  (t) => [
    uniqueIndex('categories_system_key_uq').on(t.systemKey),
    check('categories_kind_ck', sql`${t.kind} IN ('income','expense')`),
    index('categories_parent_idx').on(t.parentId),
  ],
)

export const recurringItems = sqliteTable(
  'recurring_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['income', 'expense'] }).notNull(),
    amountCents: integer('amount_cents').notNull(),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    frequency: text('frequency', { enum: ['weekly', 'monthly', 'quarterly', 'yearly'] }).notNull(),
    interval: integer('interval').notNull().default(1),
    startDate: text('start_date').notNull(),
    nextDueDate: text('next_due_date').notNull(),
    endDate: text('end_date'),
    isBill: integer('is_bill', { mode: 'boolean' }).notNull().default(false),
    billType: text('bill_type', {
      enum: [
        'rent',
        'electricity',
        'water',
        'gas',
        'internet',
        'phone',
        'transport',
        'insurance',
        'subscription',
        'other',
      ],
    }),
    autoRegister: integer('auto_register', { mode: 'boolean' }).notNull().default(false),
    notes: text('notes'),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    createdAt: timestamp('created_at'),
  },
  (t) => [
    check('recurring_amount_ck', sql`${t.amountCents} > 0`),
    check('recurring_interval_ck', sql`${t.interval} >= 1`),
    check('recurring_kind_ck', sql`${t.kind} IN ('income','expense')`),
    check(
      'recurring_frequency_ck',
      sql`${t.frequency} IN ('weekly','monthly','quarterly','yearly')`,
    ),
    index('recurring_next_due_idx').on(t.nextDueDate),
  ],
)

export const transactions = sqliteTable(
  'transactions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    kind: text('kind', {
      enum: ['opening', 'income', 'expense', 'transfer', 'adjustment'],
    }).notNull(),
    /** Con signo desde el punto de vista de la cuenta: positivo entra, negativo sale. */
    amountCents: integer('amount_cents').notNull(),
    date: text('date').notNull(),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    description: text('description').notNull().default(''),
    notes: text('notes'),
    transferId: text('transfer_id'),
    adjustmentReason: text('adjustment_reason', { enum: ['loss', 'theft', 'error', 'other'] }),
    recurringId: integer('recurring_id').references(() => recurringItems.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at').$onUpdate(() => new Date().toISOString()),
  },
  (t) => [
    check(
      'transactions_kind_amount_ck',
      sql`(${t.kind} = 'income' AND ${t.amountCents} > 0)
       OR (${t.kind} = 'expense' AND ${t.amountCents} < 0)
       OR (${t.kind} = 'transfer' AND ${t.amountCents} <> 0 AND ${t.transferId} IS NOT NULL)
       OR (${t.kind} = 'adjustment' AND ${t.amountCents} <> 0 AND ${t.adjustmentReason} IS NOT NULL)
       OR (${t.kind} = 'opening')`,
    ),
    index('transactions_account_date_idx').on(t.accountId, t.date),
    index('transactions_date_idx').on(t.date),
    index('transactions_category_idx').on(t.categoryId),
    index('transactions_transfer_idx').on(t.transferId),
  ],
)

export const attachments = sqliteTable(
  'attachments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    transactionId: integer('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    data: blob('data', { mode: 'buffer' }).notNull(),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('attachments_transaction_idx').on(t.transactionId)],
)

export const budgets = sqliteTable(
  'budgets',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    month: text('month').notNull(),
    /** NULL: sin presupuesto a partir de este mes. Un mes sin fila hereda el anterior. */
    amountCents: integer('amount_cents'),
  },
  (t) => [
    uniqueIndex('budgets_category_month_uq').on(t.categoryId, t.month),
    check('budgets_amount_ck', sql`${t.amountCents} IS NULL OR ${t.amountCents} >= 0`),
  ],
)

export const pots = sqliteTable(
  'pots',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    kind: text('kind', { enum: ['emergency', 'goal'] }).notNull(),
    name: text('name').notNull(),
    targetCents: integer('target_cents'),
    targetDate: text('target_date'),
    plannedMonthlyCents: integer('planned_monthly_cents'),
    accountId: integer('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    color: text('color').notNull().default('emerald'),
    icon: text('icon').notNull().default('piggy-bank'),
    createdAt: timestamp('created_at'),
    completedAt: text('completed_at'),
    archivedAt: text('archived_at'),
  },
  (t) => [
    check('pots_kind_ck', sql`${t.kind} IN ('emergency','goal')`),
    check('pots_target_ck', sql`${t.targetCents} IS NULL OR ${t.targetCents} > 0`),
    uniqueIndex('pots_single_emergency_uq')
      .on(t.kind)
      .where(sql`${t.kind} = 'emergency'`),
  ],
)

export const potMovements = sqliteTable(
  'pot_movements',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    potId: integer('pot_id')
      .notNull()
      .references(() => pots.id, { onDelete: 'cascade' }),
    amountCents: integer('amount_cents').notNull(),
    date: text('date').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at'),
  },
  (t) => [
    check('pot_movements_amount_ck', sql`${t.amountCents} <> 0`),
    index('pot_movements_pot_idx').on(t.potId, t.date),
  ],
)

export const debts = sqliteTable(
  'debts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    lender: text('lender'),
    kind: text('kind', {
      enum: ['loan', 'mortgage', 'credit_card', 'personal', 'other'],
    }).notNull(),
    /** Capital pendiente en el momento de registrar la deuda. */
    initialBalanceCents: integer('initial_balance_cents').notNull(),
    /** TIN anual en puntos básicos (3,5 % = 350). */
    interestRateBps: integer('interest_rate_bps').notNull().default(0),
    monthlyPaymentCents: integer('monthly_payment_cents').notNull().default(0),
    startDate: text('start_date').notNull(),
    dueDay: integer('due_day').notNull().default(1),
    accountId: integer('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    notes: text('notes'),
    createdAt: timestamp('created_at'),
    paidOffAt: text('paid_off_at'),
    archivedAt: text('archived_at'),
  },
  (t) => [
    check('debts_balance_ck', sql`${t.initialBalanceCents} > 0`),
    check('debts_rate_ck', sql`${t.interestRateBps} >= 0 AND ${t.interestRateBps} <= 10000`),
    check('debts_payment_ck', sql`${t.monthlyPaymentCents} >= 0`),
    check('debts_due_day_ck', sql`${t.dueDay} BETWEEN 1 AND 31`),
  ],
)

export const debtPayments = sqliteTable(
  'debt_payments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    debtId: integer('debt_id')
      .notNull()
      .references(() => debts.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    amountCents: integer('amount_cents').notNull(),
    principalCents: integer('principal_cents').notNull(),
    interestCents: integer('interest_cents').notNull(),
    transactionId: integer('transaction_id').references(() => transactions.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at'),
  },
  (t) => [
    check('debt_payments_amount_ck', sql`${t.amountCents} > 0`),
    check(
      'debt_payments_split_ck',
      sql`${t.principalCents} >= 0 AND ${t.interestCents} >= 0 AND ${t.principalCents} + ${t.interestCents} = ${t.amountCents}`,
    ),
    index('debt_payments_debt_idx').on(t.debtId, t.date),
  ],
)

/** Orden en que se vuelcan y restauran las tablas (respeta claves foráneas). */
export const TABLE_ORDER = [
  'settings',
  'accounts',
  'categories',
  'recurring_items',
  'transactions',
  'attachments',
  'budgets',
  'pots',
  'pot_movements',
  'debts',
  'debt_payments',
] as const

export type TableName = (typeof TABLE_ORDER)[number]
