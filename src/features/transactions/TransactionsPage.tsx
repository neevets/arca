import {
  ArrowLeftRight,
  Download,
  FileUp,
  Flag,
  Paperclip,
  Receipt,
  Scale,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type {
  TransactionDTO,
  TransactionFilters,
  TransactionKind,
} from '@shared/contracts/transactions'
import { formatLongDate } from '@shared/format'
import { parseMoney } from '@shared/money'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/confirm'
import { Input, Select } from '@/components/ui/input'
import { RowMenu } from '@/components/ui/misc'
import { EmptyState, ErrorNote, Loading, PageHeader } from '@/components/layout'
import { Amount } from '@/components/money'
import { CategoryIcon } from '@/components/visuals'
import { call } from '@/lib/api'
import { categoryOptions, useAccounts, useCategories } from '@/lib/data'
import { useMoney } from '@/lib/format'
import { pause, useMutation, useQuery } from '@/lib/hooks'
import { ADJUSTMENT_LABEL, KIND_LABEL } from '@/lib/labels'
import { useUi } from '@/lib/store'
import { cn } from '@/lib/utils'
import { CsvImportDialog } from './CsvImportDialog'
import { announceDeleted, canRestore, savedKey } from './feedback'
import { TransactionDialog } from './TransactionDialog'

const PAGE = 100

interface FilterState {
  search: string
  accountId: string
  categoryId: string
  kind: '' | 'income' | 'expense' | 'transfer' | 'other'
  from: string
  to: string
  min: string
  max: string
}

const EMPTY: FilterState = {
  search: '',
  accountId: '',
  categoryId: '',
  kind: '',
  from: '',
  to: '',
  min: '',
  max: '',
}

function toFilters(f: FilterState): Omit<TransactionFilters, 'limit' | 'offset'> {
  const kinds: TransactionKind[] | undefined =
    f.kind === '' ? undefined : f.kind === 'other' ? ['opening', 'adjustment'] : [f.kind]
  const min = parseMoney(f.min)
  const max = parseMoney(f.max)
  return {
    search: f.search.trim() || undefined,
    accountId: f.accountId ? Number(f.accountId) : undefined,
    categoryId: f.categoryId ? Number(f.categoryId) : undefined,
    kinds,
    from: f.from || undefined,
    to: f.to || undefined,
    minCents: min !== null && min >= 0 ? min : undefined,
    maxCents: max !== null && max >= 0 ? max : undefined,
  }
}

/** Length of a deleted row's fold-out (styles.css, row-out). */
const ROW_OUT_MS = 240

export function TransactionsPage() {
  const initialAccount = useUi((s) => s.transactionsAccountId)
  const openQuickAdd = useUi((s) => s.openQuickAdd)
  const toast = useUi((s) => s.toast)
  const [filters, setFilters] = useState<FilterState>({
    ...EMPTY,
    accountId: initialAccount ? String(initialAccount) : '',
  })
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [moreOpen, setMoreOpen] = useState(false)
  const [editing, setEditing] = useState<TransactionDTO | null>(null)
  const [importing, setImporting] = useState(false)
  const accounts = useAccounts(true)
  const categories = useCategories()
  const fmt = useMoney()
  const { run, attempt } = useMutation()
  const saved = useUi((s) => s.saved)
  // Rows folding away while their delete runs.
  const [removing, setRemoving] = useState<string | null>(null)

  // The search applies once typing stops.
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => ({ ...f, search })), 250)
    return () => clearTimeout(t)
  }, [search])

  const apiFilters = useMemo(() => toFilters(filters), [filters])
  const key = JSON.stringify({ ...apiFilters, limit })
  const { data, error, loading } = useQuery(`tx:${key}`, () =>
    call('transactions.list', { ...apiFilters, limit, offset: 0 }),
  )

  const set = (patch: Partial<FilterState>) => {
    setLimit(PAGE)
    setFilters((f) => ({ ...f, ...patch }))
  }
  const moreCount = [filters.kind, filters.min, filters.max, filters.from, filters.to].filter(
    (v) => v !== '',
  ).length
  const activeFilters =
    Object.entries(filters).some(([k, v]) => k !== 'search' && v !== '') || filters.search !== ''

  const groups = useMemo(() => {
    const map = new Map<string, TransactionDTO[]>()
    for (const t of data?.items ?? []) map.set(t.date, [...(map.get(t.date) ?? []), t])
    return [...map.entries()]
  }, [data])

  const remove = async (t: TransactionDTO) => {
    const ok = await confirm({
      title: t.kind === 'transfer' ? '¿Eliminar la transferencia?' : '¿Eliminar este movimiento?',
      message:
        t.kind === 'transfer'
          ? 'Se eliminarán las dos partes de la transferencia y los saldos de ambas cuentas se recalcularán.'
          : canRestore(t)
            ? 'El saldo de la cuenta se recalculará.'
            : t.attachmentCount > 0
              ? 'El saldo de la cuenta se recalculará y sus adjuntos se borrarán. Esta acción no se puede deshacer.'
              : 'El saldo de la cuenta se recalculará. Esta acción no se puede deshacer.',
      confirmLabel: 'Eliminar',
    })
    if (!ok) return
    setRemoving(savedKey(t))
    const done = await attempt(() =>
      Promise.all([call('transactions.delete', { id: t.id }), pause(ROW_OUT_MS)]),
    )
    // On success the row stays folded until the list reloads without it.
    if (done) announceDeleted(t)
    else setRemoving(null)
  }

  const exportCsv = async () => {
    const res = await run(() => call('csv.exportTransactions', apiFilters))
    if (res) toast(`${res.count} movimientos exportados.`)
  }

  const catOptions = [
    ...categoryOptions(categories.data, 'expense'),
    ...categoryOptions(categories.data, 'income'),
  ]

  return (
    <>
      <PageHeader
        title="Movimientos"
        actions={
          <>
            <Button variant="secondary" onClick={() => setImporting(true)}>
              <FileUp /> Importar CSV
            </Button>
            <Button variant="secondary" onClick={exportCsv} disabled={!data || data.total === 0}>
              <Download /> Exportar CSV
            </Button>
          </>
        }
      />

      <section aria-label="Filtros" className="mb-6 flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-0 flex-1 sm:min-w-64">
            <Search
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2"
              aria-hidden
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar"
              aria-label="Buscar movimientos"
              className="pl-10"
            />
          </div>
          <div className="order-last grid w-full grid-cols-2 gap-2 sm:order-none sm:flex sm:w-auto">
            <Select
              aria-label="Cuenta"
              className="sm:w-52"
              value={filters.accountId}
              onChange={(e) => set({ accountId: e.target.value })}
            >
              <option value="">Todas las cuentas</option>
              {accounts.data?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.archived ? ' (archivada)' : ''}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Categoría"
              className="sm:w-52"
              value={filters.categoryId}
              onChange={(e) => set({ categoryId: e.target.value })}
            >
              <option value="">Todas las categorías</option>
              {catOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </Select>
          </div>
          <Button
            variant="secondary"
            className="h-11"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((v) => !v)}
          >
            <SlidersHorizontal />
            <span className="max-sm:sr-only">Más filtros</span>
            {moreCount > 0 && ` (${moreCount})`}
          </Button>
        </div>
        {moreOpen && (
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Tipo"
              className="w-56"
              value={filters.kind}
              onChange={(e) => set({ kind: e.target.value as FilterState['kind'] })}
            >
              <option value="">Todos los tipos</option>
              <option value="expense">Gastos</option>
              <option value="income">Ingresos</option>
              <option value="transfer">Transferencias</option>
              <option value="other">Saldos iniciales y ajustes</option>
            </Select>
            <Input
              aria-label="Importe mínimo"
              className="w-28"
              inputMode="decimal"
              placeholder="Mín. €"
              value={filters.min}
              onChange={(e) => set({ min: e.target.value })}
            />
            <Input
              aria-label="Importe máximo"
              className="w-28"
              inputMode="decimal"
              placeholder="Máx. €"
              value={filters.max}
              onChange={(e) => set({ max: e.target.value })}
            />
            <Input
              type="date"
              aria-label="Desde"
              className="w-44"
              value={filters.from}
              onChange={(e) => set({ from: e.target.value })}
            />
            <span className="text-muted-foreground" aria-hidden>
              –
            </span>
            <Input
              type="date"
              aria-label="Hasta"
              className="w-44"
              value={filters.to}
              onChange={(e) => set({ to: e.target.value })}
            />
          </div>
        )}
        {activeFilters && (
          <div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearch('')
                set(EMPTY)
              }}
            >
              <X /> Quitar filtros
            </Button>
          </div>
        )}
      </section>

      {error && <ErrorNote message={error.message} />}
      {!data && loading && <Loading />}

      {data && (
        <>
          <p className="text-muted-foreground mb-3 text-sm" aria-live="polite">
            {data.total === 1
              ? '1 movimiento'
              : `${data.total.toLocaleString('es-ES')} movimientos`}
            {data.total > 0 && (
              <>
                {'. Ingresos: '}
                <span className="num text-foreground font-medium">{fmt(data.incomeCents)}</span>
                {'. Gastos: '}
                <span className="num text-foreground font-medium">{fmt(data.expenseCents)}</span>.
              </>
            )}
          </p>

          {data.total === 0 ? (
            <EmptyState
              icon={Receipt}
              title={
                activeFilters
                  ? 'No hay movimientos con estos filtros'
                  : 'Todavía no hay movimientos'
              }
              text={
                activeFilters
                  ? 'Prueba a quitar algún filtro o a buscar otra palabra.'
                  : 'Anota tus gastos e ingresos para ver aquí el historial. También puedes importar un CSV de tu banco.'
              }
              action={
                !activeFilters ? (
                  <Button onClick={() => openQuickAdd('expense')}>Anotar un gasto</Button>
                ) : undefined
              }
            />
          ) : (
            // overflow-x-clip keeps a row folding away inside the border without breaking
            // the sticky day headers, as overflow-hidden would.
            <div className="bg-surface overflow-x-clip rounded-xl border">
              {groups.map(([date, items]) => (
                <section key={date} aria-label={formatLongDate(date)} className="group">
                  <h2 className="bg-surface-muted/90 text-muted-foreground sticky top-0 z-10 border-y px-5 py-1.5 text-[0.8125rem] font-medium backdrop-blur group-first:rounded-t-xl group-first:border-t-0">
                    {formatLongDate(date)}
                  </h2>
                  <ul className="divide-y">
                    {items.map((t) => (
                      <TransactionRow
                        // A new key on save replays the row's glow.
                        key={saved?.key === savedKey(t) ? `${t.id}:${saved.token}` : t.id}
                        glow={saved?.key === savedKey(t)}
                        leaving={removing === savedKey(t)}
                        t={t}
                        onEdit={() => setEditing(t)}
                        onDelete={() => remove(t)}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
          {data.items.length < data.total && (
            <div className="mt-4 flex justify-center">
              <Button
                variant="secondary"
                onClick={() => setLimit((l) => Math.min(l + PAGE, 500))}
                disabled={limit >= 500}
              >
                {limit >= 500 ? 'Usa los filtros para ver movimientos más antiguos' : 'Mostrar más'}
              </Button>
            </div>
          )}
        </>
      )}

      {editing && <TransactionDialog transaction={editing} onClose={() => setEditing(null)} />}
      {importing && <CsvImportDialog onClose={() => setImporting(false)} />}
    </>
  )
}

function TransactionRow({
  t,
  glow,
  leaving,
  onEdit,
  onDelete,
}: {
  t: TransactionDTO
  /** Just saved: rises in and glows once in the brand color. */
  glow: boolean
  /** Being deleted: folds away. */
  leaving: boolean
  onEdit(): void
  onDelete(): void
}) {
  const editable = t.kind === 'income' || t.kind === 'expense' || t.kind === 'transfer'
  const title =
    t.description ||
    (t.kind === 'transfer'
      ? t.amountCents < 0
        ? `A ${t.counterpartAccountName ?? 'otra cuenta'}`
        : `Desde ${t.counterpartAccountName ?? 'otra cuenta'}`
      : t.kind === 'adjustment'
        ? `Ajuste: ${t.adjustmentReason ? ADJUSTMENT_LABEL[t.adjustmentReason] : ''}`
        : (t.categoryName ?? KIND_LABEL[t.kind]))
  const subtitle =
    t.kind === 'income' || t.kind === 'expense'
      ? `${t.categoryName ?? 'Sin categoría'}, ${t.accountName}`
      : t.kind === 'transfer' && t.description
        ? `${KIND_LABEL.transfer}, ${t.accountName}`
        : t.accountName
  const KindIcon = t.kind === 'transfer' ? ArrowLeftRight : t.kind === 'opening' ? Flag : Scale

  return (
    <li
      className={cn(
        'group flex items-center gap-3 px-5 py-3',
        glow && 'animate-row-in',
        leaving && 'animate-row-out pointer-events-none overflow-hidden',
      )}
    >
      {t.kind === 'income' || t.kind === 'expense' ? (
        <CategoryIcon icon={t.categoryIcon} color={t.categoryColor} />
      ) : (
        <span
          aria-hidden
          className="bg-surface-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-lg"
        >
          <KindIcon className="size-[18px]" />
        </span>
      )}
      <button
        onClick={editable ? onEdit : undefined}
        className={cn('min-w-0 flex-1 text-left', editable && 'underline-offset-4 hover:underline')}
        disabled={!editable}
      >
        <p className="truncate font-medium">{title}</p>
        <p className="text-muted-foreground truncate text-sm">
          {subtitle}
          {t.notes ? `. ${t.notes}` : ''}
        </p>
      </button>
      {t.attachmentCount > 0 && (
        <span
          className="text-muted-foreground flex items-center gap-1 text-sm"
          title={`${t.attachmentCount} adjuntos`}
        >
          <Paperclip className="size-4" aria-hidden />
          <span className="sr-only">Adjuntos:</span>
          {t.attachmentCount}
        </span>
      )}
      <Amount
        cents={t.amountCents}
        signed
        className={cn('font-medium', t.kind === 'transfer' && 'text-muted-foreground')}
        tone={t.kind === 'income' ? 'auto' : 'none'}
      />
      <RowMenu
        label={`Acciones de ${title}`}
        actions={[
          { label: 'Editar', onSelect: onEdit, hidden: !editable },
          { label: 'Eliminar', onSelect: onDelete, danger: true },
        ]}
      />
    </li>
  )
}
