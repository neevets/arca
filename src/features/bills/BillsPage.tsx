import { CalendarClock, Check, CircleAlert, Clock, Plus } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import {
  BILL_TYPES,
  FREQUENCIES,
  type BillType,
  type CalendarEntry,
  type FrequencyName,
  type RecurringDTO,
} from '@shared/contracts/recurring'
import { currentMonth, daysInMonth, todayISO } from '@shared/dates'
import { formatDate, formatLongDate } from '@shared/format'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/confirm'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input, Select, Textarea } from '@/components/ui/input'
import { Badge, RowMenu, Segmented, Switch } from '@/components/ui/misc'
import {
  EmptyState,
  ErrorNote,
  Loading,
  MonthPicker,
  PageHeader,
  Panel,
  Stat,
} from '@/components/layout'
import { MoneyInput, useMoneyField } from '@/components/money'
import { call } from '@/lib/api'
import { categoryOptions, useAccounts, useCategories } from '@/lib/data'
import { useMoney } from '@/lib/format'
import { undoAction, useMutation, useQuery } from '@/lib/hooks'
import { BILL_TYPE_LABEL, FREQUENCY_LABEL, frequencyText } from '@/lib/labels'
import { cn } from '@/lib/utils'

const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']

export function BillsPage() {
  const [month, setMonth] = useState(currentMonth())
  const forecast = useQuery(`forecast:${month}`, () => call('recurring.forecast', { month }))
  const items = useQuery('recurring', () => call('recurring.list', {}))
  const [editing, setEditing] = useState<RecurringDTO | 'new' | null>(null)
  const [registering, setRegistering] = useState<RecurringDTO | null>(null)
  const fmt = useMoney()

  const error = forecast.error ?? items.error
  if (error) return <ErrorNote message={error.message} />
  if (!forecast.data || !items.data) return <Loading />

  const f = forecast.data
  const bills = items.data.filter((r) => r.isBill)
  const others = items.data.filter((r) => !r.isBill)

  return (
    <>
      <PageHeader
        title="Facturas y recibos"
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus /> Nuevo recibo
          </Button>
        }
      />

      {items.data.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="Añade tus recibos"
          text="Con tus pagos fijos podrás ver el calendario del mes y cuánto te queda por pagar."
          action={<Button onClick={() => setEditing('new')}>Nuevo recibo</Button>}
        />
      ) : (
        <div className="flex flex-col gap-6">
          <section
            className="bg-surface rounded-xl border px-6 py-5"
            aria-label="Previsión del mes"
          >
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-semibold">Previsión</h2>
              <MonthPicker month={month} onChange={setMonth} />
            </div>
            <div className="grid grid-cols-2 gap-6 md:grid-cols-4">
              <Stat label="Ingresos previstos" value={fmt(f.expectedIncomeCents)} />
              <Stat label="Pagos previstos" value={fmt(f.expectedExpenseCents)} />
              <Stat label="Ya pagado" value={fmt(f.paidExpenseCents)} />
              <Stat
                label="Pendiente de pagar"
                value={fmt(f.pendingExpenseCents)}
                hint={`Media mensual: ${fmt(f.monthlyBillsCents)}`}
              />
            </div>
          </section>

          <Panel title="Calendario de vencimientos">
            <Calendar month={month} entries={f.entries} />
          </Panel>

          <RecurringList
            title="Facturas y recibos"
            items={bills}
            onEdit={setEditing}
            onRegister={setRegistering}
          />
          <RecurringList
            title="Otros movimientos periódicos"
            items={others}
            onEdit={setEditing}
            onRegister={setRegistering}
          />
        </div>
      )}

      {editing && (
        <RecurringDialog
          item={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {registering && <RegisterDialog item={registering} onClose={() => setRegistering(null)} />}
    </>
  )
}

function statusInfo(e: CalendarEntry) {
  if (e.status === 'paid')
    return { icon: Check, label: e.kind === 'income' ? 'Cobrado' : 'Pagado', cls: 'text-positive' }
  if (e.status === 'overdue') return { icon: CircleAlert, label: 'Vencido', cls: 'text-danger' }
  return { icon: Clock, label: 'Pendiente', cls: 'text-muted-foreground' }
}

function Calendar({ month, entries }: { month: string; entries: CalendarEntry[] }) {
  const fmt = useMoney()
  const [y, m] = month.split('-').map(Number) as [number, number]
  const days = daysInMonth(y, m)
  const offset = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7
  const today = todayISO()
  const byDay = useMemo(() => {
    const map = new Map<number, CalendarEntry[]>()
    for (const e of entries) {
      const d = Number(e.date.slice(8, 10))
      map.set(d, [...(map.get(d) ?? []), e])
    }
    return map
  }, [entries])

  if (entries.length === 0)
    return <p className="text-muted-foreground py-4 text-sm">No hay vencimientos este mes.</p>

  return (
    <>
      <div
        className="bg-border hidden grid-cols-7 gap-px overflow-hidden rounded-lg border md:grid"
        role="grid"
        aria-label="Calendario del mes"
      >
        {WEEKDAYS.map((d) => (
          <div
            key={d}
            role="columnheader"
            className="bg-surface-muted text-muted-foreground px-2 py-1.5 text-xs font-medium"
          >
            {d}
          </div>
        ))}
        {Array.from({ length: offset }, (_, i) => (
          <div key={`e${i}`} className="bg-surface" aria-hidden />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const day = i + 1
          const date = `${month}-${String(day).padStart(2, '0')}`
          const list = byDay.get(day) ?? []
          return (
            <div
              key={day}
              role="gridcell"
              aria-label={formatLongDate(date)}
              className="bg-surface min-h-24 p-1.5"
            >
              <p
                className={cn(
                  'mb-1 text-xs',
                  date === today
                    ? 'bg-brand-soft text-brand-ink inline-flex size-6 items-center justify-center rounded-full font-semibold'
                    : 'text-muted-foreground',
                )}
              >
                {day}
              </p>
              <ul className="flex flex-col gap-1">
                {list.map((e, k) => {
                  const s = statusInfo(e)
                  return (
                    <li
                      key={k}
                      className={cn(
                        'rounded px-1.5 py-1 text-xs leading-tight',
                        e.status === 'overdue'
                          ? 'bg-danger-soft'
                          : e.status === 'paid'
                            ? 'bg-surface-muted'
                            : 'bg-surface-muted',
                      )}
                    >
                      <span className="flex items-center gap-1">
                        <s.icon className={cn('size-3 shrink-0', s.cls)} aria-label={s.label} />
                        <span className="truncate font-medium">{e.name}</span>
                      </span>
                      <span className="num">
                        {fmt(e.kind === 'income' ? e.amountCents : -e.amountCents, {
                          signed: true,
                        })}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </div>
      {/* Equivalent list: always available for screen readers and narrow windows. */}
      <ul className="divide-y md:sr-only">
        {entries.map((e, k) => {
          const s = statusInfo(e)
          return (
            <li key={k} className="flex items-center gap-3 py-2.5">
              <span className="num text-muted-foreground w-24 text-sm">{formatDate(e.date)}</span>
              <span className="flex-1">{e.name}</span>
              <span className={cn('flex items-center gap-1 text-sm', s.cls)}>
                <s.icon className="size-4" aria-hidden /> {s.label}
              </span>
              <span className="num font-medium">
                {fmt(e.kind === 'income' ? e.amountCents : -e.amountCents, { signed: true })}
              </span>
            </li>
          )
        })}
      </ul>
    </>
  )
}

function RecurringList({
  title,
  items,
  onEdit,
  onRegister,
}: {
  title: string
  items: RecurringDTO[]
  onEdit(r: RecurringDTO): void
  onRegister(r: RecurringDTO): void
}) {
  const fmt = useMoney()
  const { attempt } = useMutation()
  if (items.length === 0) return null

  const remove = async (r: RecurringDTO) => {
    const ok = await confirm({
      title: `¿Eliminar «${r.name}»?`,
      message: 'Dejará de avisarte. Los pagos que ya registraste se conservan en Movimientos.',
      confirmLabel: 'Eliminar',
    })
    if (ok) await attempt(() => call('recurring.delete', { id: r.id }), 'Recibo eliminado')
  }

  return (
    <section className="bg-surface rounded-xl border" aria-label={title}>
      <h2 className="border-b px-5 py-3 font-semibold">{title}</h2>
      <ul className="divide-y">
        {items.map((r) => (
          <li
            key={r.id}
            className={cn(
              'flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5',
              !r.active && 'opacity-60',
            )}
          >
            <div className="min-w-0 flex-1 max-sm:basis-full">
              <p className="flex items-center gap-2 font-medium">
                {r.name}
                {!r.active && <Badge>En pausa</Badge>}
                {r.finished && <Badge>Terminado</Badge>}
                {r.overdue && r.active && (
                  <Badge tone="danger">
                    <CircleAlert className="size-3.5" aria-hidden /> Vencido
                  </Badge>
                )}
              </p>
              <p className="text-muted-foreground text-sm">
                {[
                  frequencyText(r.frequency, r.interval),
                  r.billType ? BILL_TYPE_LABEL[r.billType] : r.categoryName,
                  r.accountName,
                ]
                  .filter(Boolean)
                  .join(', ')}
                {r.active && !r.finished && `. Próximo: ${formatDate(r.nextDueDate)}`}
                {r.autoRegister && '. Se anota solo'}
              </p>
            </div>
            <span className={cn('num font-semibold', r.kind === 'income' && 'text-positive')}>
              {fmt(r.kind === 'income' ? r.amountCents : -r.amountCents, { signed: true })}
            </span>
            {r.active && !r.finished && (
              <Button
                size="sm"
                variant={r.overdue ? 'primary' : 'secondary'}
                onClick={() => onRegister(r)}
              >
                {r.kind === 'income' ? 'Marcar cobrado' : 'Marcar pagado'}
              </Button>
            )}
            <RowMenu
              label={`Acciones de ${r.name}`}
              actions={[
                { label: 'Editar', onSelect: () => onEdit(r) },
                {
                  label: 'Saltar el próximo',
                  onSelect: () =>
                    void attempt(
                      () => call('recurring.skipNext', { id: r.id }),
                      'Vencimiento saltado',
                    ),
                  hidden: !r.active || r.finished,
                },
                {
                  label: r.active ? 'Poner en pausa' : 'Reanudar',
                  onSelect: () =>
                    void attempt(
                      () => call('recurring.setActive', { id: r.id, active: !r.active }),
                      {
                        message: r.active ? 'Recibo en pausa' : 'Recibo reanudado',
                        detail: r.name,
                        action: undoAction(
                          () => call('recurring.setActive', { id: r.id, active: r.active }),
                          { done: 'Cambio deshecho' },
                        ),
                      },
                    ),
                },
                { label: 'Eliminar', danger: true, onSelect: () => void remove(r) },
              ]}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}

function RegisterDialog({ item, onClose }: { item: RecurringDTO; onClose(): void }) {
  const accounts = useAccounts()
  const { attempt, pending } = useMutation()
  const amount = useMoneyField(item.amountCents)
  const [date, setDate] = useState(item.nextDueDate > todayISO() ? todayISO() : item.nextDueDate)
  const [accountId, setAccountId] = useState(String(item.accountId))
  const [touched, setTouched] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (amount.error || amount.cents === null) return
    const ok = await attempt(
      () =>
        call('recurring.registerNext', {
          id: item.id,
          amountCents: amount.cents!,
          date,
          accountId: Number(accountId),
        }),
      item.kind === 'income' ? 'Cobro anotado' : 'Pago anotado',
    )
    if (ok) onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={item.name}
      description={`Vencimiento del ${formatLongDate(item.nextDueDate)}. Se anotará en Movimientos.`}
      size="sm"
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field
          label="Importe real"
          error={touched ? amount.error : undefined}
          hint="Cámbialo si esta vez ha sido distinto."
        >
          <MoneyInput autoFocus value={amount.text} onValueChange={amount.setText} />
        </Field>
        <Field label="Fecha">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Cuenta">
          <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.data
              ?.filter((a) => !a.archived)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </Select>
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={pending}>
            {item.kind === 'income' ? 'Anotar cobro' : 'Anotar pago'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function RecurringDialog({ item, onClose }: { item: RecurringDTO | null; onClose(): void }) {
  const accounts = useAccounts()
  const categories = useCategories()
  const { run, pending } = useMutation()
  const [kind, setKind] = useState<'expense' | 'income'>(item?.kind ?? 'expense')
  const [isBill, setIsBill] = useState(item?.isBill ?? true)
  const [billType, setBillType] = useState<BillType>(item?.billType ?? 'other')
  const [name, setName] = useState(item?.name ?? '')
  const amount = useMoneyField(item?.amountCents ?? null)
  const [accountId, setAccountId] = useState(item ? String(item.accountId) : '')
  const [categoryId, setCategoryId] = useState(item?.categoryId ? String(item.categoryId) : '')
  const [frequency, setFrequency] = useState<FrequencyName>(item?.frequency ?? 'monthly')
  const [interval, setInterval] = useState(String(item?.interval ?? 1))
  const [startDate, setStartDate] = useState(item?.startDate ?? todayISO())
  const [endDate, setEndDate] = useState(item?.endDate ?? '')
  const [autoRegister, setAutoRegister] = useState(item?.autoRegister ?? false)
  const [notes, setNotes] = useState(item?.notes ?? '')
  const [touched, setTouched] = useState(false)

  const activeAccounts = accounts.data?.filter((a) => !a.archived) ?? []
  const account = accountId || (activeAccounts[0] ? String(activeAccounts[0].id) : '')
  const n = Number(interval)
  const errors = {
    name: name.trim() ? undefined : 'Ponle un nombre.',
    amount: amount.error,
    account: account ? undefined : 'Necesitas al menos una cuenta.',
    interval: Number.isInteger(n) && n >= 1 && n <= 24 ? undefined : 'Entre 1 y 24.',
    end: endDate && endDate < startDate ? 'Debe ser posterior a la primera fecha.' : undefined,
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (Object.values(errors).some(Boolean)) return
    const data = {
      name: name.trim(),
      kind,
      amountCents: amount.cents!,
      accountId: Number(account),
      categoryId: categoryId ? Number(categoryId) : null,
      frequency,
      interval: n,
      startDate,
      endDate: endDate || null,
      isBill: kind === 'expense' && isBill,
      billType: kind === 'expense' && isBill ? billType : null,
      autoRegister,
      notes: notes.trim() || null,
    }
    const ok = item
      ? await run(() => call('recurring.update', { id: item.id, data }), 'Recibo actualizado')
      : await run(() => call('recurring.create', data), 'Recibo creado')
    if (ok) onClose()
  }

  const show = (k: keyof typeof errors) => (touched ? errors[k] : undefined)

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={item ? 'Editar recibo' : 'Nuevo recibo o pago periódico'}
      size="lg"
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Segmented
          label="Tipo"
          value={kind}
          onChange={(k) => {
            setKind(k)
            setCategoryId('')
          }}
          options={[
            { value: 'expense', label: 'Pago' },
            { value: 'income', label: 'Cobro' },
          ]}
        />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Nombre" error={show('name')}>
            <Input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={kind === 'expense' ? 'Alquiler, luz, Netflix…' : 'Nómina, pensión…'}
              maxLength={60}
            />
          </Field>
          <Field label="Importe" error={show('amount')} hint="Si cambia cada vez, pon el habitual.">
            <MoneyInput value={amount.text} onValueChange={amount.setText} />
          </Field>
        </div>
        {kind === 'expense' && (
          <div className="grid grid-cols-2 items-end gap-3">
            <label className="flex h-11 items-center justify-between gap-3">
              <span>Es una factura o recibo</span>
              <Switch
                checked={isBill}
                onCheckedChange={setIsBill}
                label="Es una factura o recibo"
              />
            </label>
            {isBill && (
              <Field label="Tipo de recibo">
                <Select value={billType} onChange={(e) => setBillType(e.target.value as BillType)}>
                  {BILL_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {BILL_TYPE_LABEL[t]}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Cuenta" error={show('account')}>
            <Select value={account} onChange={(e) => setAccountId(e.target.value)}>
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Categoría">
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Sin categoría</option>
              {categoryOptions(categories.data, kind).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Frecuencia">
            <Select
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as FrequencyName)}
            >
              {FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {FREQUENCY_LABEL[f]}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Repetir cada"
            error={show('interval')}
            hint={n > 1 ? frequencyText(frequency, n) : undefined}
          >
            <Input
              type="number"
              min={1}
              max={24}
              value={interval}
              onChange={(e) => setInterval(e.target.value)}
            />
          </Field>
          <Field
            label="Primer vencimiento"
            hint={item && !item.finished ? `Próximo: ${formatDate(item.nextDueDate)}` : undefined}
          >
            <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
        </div>
        <Field label="Último vencimiento (opcional)" error={show('end')}>
          <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </Field>
        <label className="flex items-start justify-between gap-4">
          <span>
            <span className="block">Anotarlo automáticamente</span>
            <span className="text-muted-foreground text-sm">
              Útil para domiciliaciones de importe fijo. Si no, te avisaremos para que lo confirmes.
            </span>
          </span>
          <Switch
            checked={autoRegister}
            onCheckedChange={setAutoRegister}
            label="Anotarlo automáticamente"
          />
        </label>
        <Field label="Notas (opcional)">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={pending}>
            {item ? 'Guardar cambios' : 'Crear'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
