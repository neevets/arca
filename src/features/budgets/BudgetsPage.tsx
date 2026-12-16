import { AlertTriangle, Gauge } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { BudgetItemDTO } from '@shared/contracts/budgets'
import { currentMonth } from '@shared/dates'
import { formatMonth } from '@shared/format'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Badge, Progress } from '@/components/ui/misc'
import { EmptyState, ErrorNote, Loading, MonthPicker, PageHeader, Stat } from '@/components/layout'
import { MoneyInput, useMoneyField } from '@/components/money'
import { CategoryIcon } from '@/components/visuals'
import { call } from '@/lib/api'
import { useMoney } from '@/lib/format'
import { useMutation, useQuery } from '@/lib/hooks'
import { cn } from '@/lib/utils'

export function BudgetsPage() {
  const [month, setMonth] = useState(currentMonth())
  const { data, error, loading } = useQuery(`budgets:${month}`, () =>
    call('budgets.overview', { month }),
  )
  const fmt = useMoney()
  const [editing, setEditing] = useState<BudgetItemDTO | null>(null)

  if (error) return <ErrorNote message={error.message} />
  if (!data) return loading ? <Loading /> : null

  const withBudget = data.items.filter((i) => i.budgetCents !== null)
  const without = data.items.filter((i) => i.budgetCents === null)
  const essential = withBudget.filter((i) => i.isEssential)
  const other = withBudget.filter((i) => !i.isEssential)

  const list = (title: string, items: BudgetItemDTO[], spent: number, budget: number) =>
    items.length > 0 && (
      <section className="bg-surface rounded-xl border" aria-label={title}>
        <div className="flex items-baseline justify-between border-b px-5 py-3">
          <h2 className="font-semibold">{title}</h2>
          <span className="num text-muted-foreground text-sm">
            {fmt(spent)} de {fmt(budget)}
          </span>
        </div>
        <ul className="divide-y">
          {items.map((i) => (
            <BudgetRow key={i.categoryId} item={i} onEdit={() => setEditing(i)} />
          ))}
        </ul>
      </section>
    )

  return (
    <>
      <PageHeader
        title="Presupuestos"
        actions={<MonthPicker month={month} onChange={setMonth} />}
      />

      {withBudget.length === 0 ? (
        <EmptyState
          icon={Gauge}
          title="Aún no tienes presupuestos"
          text="Elige una categoría de la lista de abajo y fija cuánto quieres gastar al mes. Te avisaremos al llegar al 80 % y al pasarte."
        />
      ) : (
        <div className="mb-8 grid grid-cols-2 gap-6 border-b pb-8 md:grid-cols-4">
          <Stat label="Presupuestado" value={fmt(data.totalBudgetCents)} />
          <Stat
            label="Gastado"
            value={fmt(data.totalSpentCents)}
            tone={data.totalSpentCents > data.totalBudgetCents ? 'danger' : undefined}
          />
          <Stat
            label="Queda"
            value={fmt(data.totalBudgetCents - data.totalSpentCents)}
            tone={data.totalBudgetCents - data.totalSpentCents < 0 ? 'danger' : undefined}
          />
          <Stat label="Fuera de presupuesto" value={fmt(data.unbudgetedSpentCents)} />
        </div>
      )}

      <div className="flex flex-col gap-6">
        {list('Esenciales', essential, data.essentialSpentCents, data.essentialBudgetCents)}
        {list('No esenciales', other, data.nonEssentialSpentCents, data.nonEssentialBudgetCents)}
        {without.length > 0 && (
          <section className="bg-surface rounded-xl border" aria-label="Sin presupuesto">
            <div className="border-b px-5 py-3">
              <h2 className="font-semibold">Sin presupuesto</h2>
            </div>
            <ul className="divide-y">
              {without.map((i) => (
                <li key={i.categoryId} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                  <CategoryIcon icon={i.icon} color={i.color} />
                  <span className="min-w-0 flex-1">
                    <span className="block">
                      {i.name}
                      {i.isEssential && (
                        <span className="text-muted-foreground ml-2 text-sm">esencial</span>
                      )}
                    </span>
                    {i.spentCents > 0 && (
                      <span className="num text-muted-foreground block text-sm">
                        {fmt(i.spentCents)} gastado
                      </span>
                    )}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setEditing(i)}
                    aria-label={`Fijar presupuesto de ${i.name}`}
                  >
                    Fijar<span className="max-sm:hidden"> presupuesto</span>
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {editing && <BudgetDialog item={editing} month={month} onClose={() => setEditing(null)} />}
    </>
  )
}

function BudgetRow({ item, onEdit }: { item: BudgetItemDTO; onEdit(): void }) {
  const fmt = useMoney()
  const tone =
    item.status === 'exceeded' ? 'danger' : item.status === 'warning' ? 'warning' : 'neutral'
  return (
    <li className="px-5 py-4">
      <div className="flex items-center gap-3">
        <CategoryIcon icon={item.icon} color={item.color} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <p className="font-medium">
              {item.name}
              {item.status === 'exceeded' && (
                <span className="ml-2 inline-flex align-middle">
                  <Badge tone="danger">
                    <AlertTriangle className="size-3.5" aria-hidden /> Superado
                  </Badge>
                </span>
              )}
              {item.status === 'warning' && (
                <span className="ml-2 inline-flex align-middle">
                  <Badge tone="warning">Cerca del límite</Badge>
                </span>
              )}
            </p>
            <p className="num text-sm">
              <span className="font-medium">{fmt(item.spentCents)}</span>
              <span className="text-muted-foreground"> de {fmt(item.budgetCents ?? 0)}</span>
            </p>
          </div>
          <div className="mt-2">
            <Progress
              value={item.percent / 100}
              tone={tone}
              label={`${item.name}: ${item.percent} % del presupuesto`}
            />
          </div>
          <p
            className={cn(
              'mt-1.5 text-sm',
              item.remainingCents < 0 ? 'text-danger' : 'text-muted-foreground',
            )}
          >
            {item.remainingCents >= 0
              ? `Quedan ${fmt(item.remainingCents)}`
              : `Te has pasado ${fmt(-item.remainingCents)}`}
            {item.inherited && ', presupuesto repetido de meses anteriores'}
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={onEdit}
          aria-label={`Cambiar presupuesto de ${item.name}`}
        >
          Cambiar
        </Button>
      </div>
    </li>
  )
}

function BudgetDialog({
  item,
  month,
  onClose,
}: {
  item: BudgetItemDTO
  month: string
  onClose(): void
}) {
  const { attempt, pending } = useMutation()
  const amount = useMoneyField(item.budgetCents, { allowZero: true })
  const [touched, setTouched] = useState(false)

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (amount.error || amount.cents === null) return
    if (
      await attempt(
        () =>
          call('budgets.set', { categoryId: item.categoryId, month, amountCents: amount.cents }),
        'Presupuesto guardado',
      )
    )
      onClose()
  }
  const remove = async () => {
    if (
      await attempt(
        () => call('budgets.set', { categoryId: item.categoryId, month, amountCents: null }),
        'Presupuesto eliminado',
      )
    )
      onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Presupuesto de ${item.name}`}
      description={`Se aplica desde ${formatMonth(month).toLowerCase()} en adelante. Los meses anteriores no cambian.`}
      size="sm"
    >
      <form onSubmit={save} className="flex flex-col gap-4">
        <Field label="Cantidad al mes" error={touched ? amount.error : undefined}>
          <MoneyInput autoFocus value={amount.text} onValueChange={amount.setText} />
        </Field>
        <div className="flex justify-between gap-2 pt-2">
          {item.budgetCents !== null ? (
            <Button variant="ghost" className="text-danger" onClick={remove} disabled={pending}>
              Quitar presupuesto
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pending}>
              Guardar
            </Button>
          </div>
        </div>
      </form>
    </Dialog>
  )
}
