import { AlertTriangle, HandCoins, Plus } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { DEBT_KINDS, type DebtDTO, type DebtKind } from '@shared/contracts/debts'
import { todayISO } from '@shared/dates'
import { formatDate, formatLongDate } from '@shared/format'
import { parseMoney } from '@shared/money'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/confirm'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input, Select, Textarea } from '@/components/ui/input'
import { Badge, Progress, RowMenu, Switch } from '@/components/ui/misc'
import { EmptyState, ErrorNote, Loading, PageHeader, Stat } from '@/components/layout'
import { MoneyInput, useMoneyField } from '@/components/money'
import { call } from '@/lib/api'
import { useAccounts } from '@/lib/data'
import { useMoney } from '@/lib/format'
import { useMutation, useQuery } from '@/lib/hooks'
import { DEBT_KIND_LABEL } from '@/lib/labels'
import { cn } from '@/lib/utils'

const pctFmt = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })

function parseRate(text: string): number | null {
  const t = text.trim().replace('%', '').replace(',', '.')
  if (t === '') return 0
  const v = Number(t)
  return Number.isFinite(v) && v >= 0 && v <= 100 ? Math.round(v * 100) : null
}

export function DebtsPage() {
  const [showArchived, setShowArchived] = useState(false)
  const { data, error, loading } = useQuery(`debts:${showArchived}`, () =>
    call('debts.list', { includeArchived: showArchived }),
  )
  const fmt = useMoney()
  const [editing, setEditing] = useState<DebtDTO | 'new' | null>(null)

  if (error) return <ErrorNote message={error.message} />
  if (!data) return loading ? <Loading /> : null

  const active = data.filter((d) => !d.archived)
  const pending = active.filter((d) => !d.paidOff)
  const total = pending.reduce((s, d) => s + d.outstandingCents, 0)
  const monthly = pending.reduce((s, d) => s + d.monthlyPaymentCents, 0)
  const interest = pending.reduce((s, d) => s + d.monthlyInterestCents, 0)

  return (
    <>
      <PageHeader
        title="Deudas"
        description="Préstamos, hipoteca, tarjetas o dinero que debes a alguien. Registra cada pago para saber cuánto queda y cuándo terminarás."
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus /> Nueva deuda
          </Button>
        }
      />
      {active.length === 0 ? (
        <EmptyState
          icon={HandCoins}
          title="No tienes deudas registradas"
          text="Si tienes un préstamo o debes dinero, añádelo para seguir los pagos y ver cuándo lo terminarás de pagar."
          action={<Button onClick={() => setEditing('new')}>Nueva deuda</Button>}
        />
      ) : (
        <>
          <div className="bg-surface mb-6 grid grid-cols-1 gap-6 rounded-xl border px-6 py-5 sm:grid-cols-3">
            <Stat label="Total pendiente" value={fmt(total)} />
            <Stat label="Cuotas al mes" value={fmt(monthly)} />
            <Stat label="Intereses este mes (aprox.)" value={fmt(interest)} />
          </div>
          <ul className="flex flex-col gap-4">
            {active.map((d) => (
              <DebtItem key={d.id} debt={d} onEdit={() => setEditing(d)} />
            ))}
          </ul>
        </>
      )}
      <div className="mt-6">
        <Button variant="ghost" size="sm" onClick={() => setShowArchived(!showArchived)}>
          {showArchived ? 'Ocultar deudas archivadas' : 'Ver deudas archivadas'}
        </Button>
        {showArchived && (
          <ul className="mt-3 flex flex-col gap-4">
            {data.filter((d) => d.archived).length === 0 && (
              <li className="text-muted-foreground text-sm">No hay deudas archivadas.</li>
            )}
            {data
              .filter((d) => d.archived)
              .map((d) => (
                <DebtItem key={d.id} debt={d} onEdit={() => setEditing(d)} />
              ))}
          </ul>
        )}
      </div>
      {editing && (
        <DebtDialog debt={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
    </>
  )
}

function DebtItem({ debt: d, onEdit }: { debt: DebtDTO; onEdit(): void }) {
  const fmt = useMoney()
  const { attempt } = useMutation()
  const [paying, setPaying] = useState(false)
  const [open, setOpen] = useState(false)

  const remove = async () => {
    const ok = await confirm({
      title: `¿Eliminar «${d.name}»?`,
      message:
        'Se borrará la deuda y su historial de pagos. Los gastos que ya se anotaron en tus cuentas se conservan.',
      confirmLabel: 'Eliminar',
    })
    if (ok) await attempt(() => call('debts.delete', { id: d.id }), 'Deuda eliminada')
  }

  return (
    <li className="bg-surface rounded-xl border px-5 py-4">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="flex flex-wrap items-center gap-2 font-semibold">
              {d.name}
              {d.paidOff && <Badge tone="positive">Pagada</Badge>}
              {d.overdue && !d.paidOff && <Badge tone="danger">Cuota vencida</Badge>}
              {d.archived && <Badge>Archivada</Badge>}
            </h2>
            <p className="num">
              <span className="text-lg font-semibold">{fmt(d.outstandingCents)}</span>
              <span className="text-muted-foreground">
                {' '}
                pendientes de {fmt(d.initialBalanceCents)}
              </span>
            </p>
          </div>
          <p className="text-muted-foreground text-sm">
            {[
              DEBT_KIND_LABEL[d.kind],
              d.lender,
              `TIN ${pctFmt.format(d.interestRateBps / 100)} %`,
              d.monthlyPaymentCents > 0 ? `cuota de ${fmt(d.monthlyPaymentCents)}` : null,
            ]
              .filter(Boolean)
              .join(', ')}
          </p>
          <div className="mt-3">
            <Progress value={d.progress} label={`Pagado de ${d.name}`} />
          </div>
          {!d.paidOff && (
            <p className="text-muted-foreground mt-2 text-sm">
              {d.nextDueDate && `Próxima cuota: ${formatDate(d.nextDueDate)}. `}
              {d.payoffDate && `Terminarás de pagar hacia ${formatLongDate(d.payoffDate)}`}
              {d.payoffDate &&
                d.remainingInterestCents !== null &&
                `, con unos ${fmt(d.remainingInterestCents)} de intereses`}
              {d.payoffDate && '.'}
            </p>
          )}
          {d.paymentTooLow && !d.paidOff && (
            <p
              role="alert"
              className="bg-warning-soft text-warning mt-2 flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              La cuota no cubre los intereses ({fmt(d.monthlyInterestCents)} al mes): la deuda no
              baja. Revisa la cuota o el tipo de interés.
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {!d.paidOff && !d.archived && (
              <Button size="sm" onClick={() => setPaying(true)}>
                Registrar pago
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
              {open ? 'Ocultar pagos' : 'Ver pagos'}
            </Button>
          </div>
          {open && <Payments debtId={d.id} />}
        </div>
        <RowMenu
          label={`Acciones de ${d.name}`}
          actions={[
            { label: 'Editar', onSelect: onEdit },
            {
              label: d.archived ? 'Recuperar' : 'Archivar',
              onSelect: () =>
                void attempt(() => call('debts.setArchived', { id: d.id, archived: !d.archived })),
            },
            { label: 'Eliminar', danger: true, onSelect: () => void remove() },
          ]}
        />
      </div>
      {paying && <PaymentDialog debt={d} onClose={() => setPaying(false)} />}
    </li>
  )
}

function Payments({ debtId }: { debtId: number }) {
  const { data } = useQuery(`payments:${debtId}`, () => call('debts.payments', { debtId }))
  const fmt = useMoney()
  const { attempt } = useMutation()
  if (!data) return null
  if (data.length === 0)
    return (
      <p className="text-muted-foreground mt-3 border-t pt-3 text-sm">
        Aún no hay pagos registrados.
      </p>
    )
  return (
    <table className="mt-3 w-full border-t text-sm">
      <caption className="sr-only">Historial de pagos</caption>
      <thead className="text-muted-foreground text-left">
        <tr>
          <th scope="col" className="py-2 font-medium">
            Fecha
          </th>
          <th scope="col" className="py-2 text-right font-medium">
            Pago
          </th>
          <th scope="col" className="py-2 text-right font-medium">
            Capital
          </th>
          <th scope="col" className="py-2 text-right font-medium">
            Intereses
          </th>
          <th scope="col">
            <span className="sr-only">Acciones</span>
          </th>
        </tr>
      </thead>
      <tbody className="num divide-y">
        {data.map((p) => (
          <tr key={p.id}>
            <td className="py-2">{formatDate(p.date)}</td>
            <td className="py-2 text-right font-medium">{fmt(p.amountCents)}</td>
            <td className="py-2 text-right">{fmt(p.principalCents)}</td>
            <td className="py-2 text-right">{fmt(p.interestCents)}</td>
            <td className="w-10 text-right">
              <RowMenu
                label="Acciones del pago"
                actions={[
                  {
                    label: 'Eliminar pago',
                    danger: true,
                    onSelect: async () => {
                      const ok = await confirm({
                        title: '¿Eliminar este pago?',
                        message: p.transactionId
                          ? 'También se eliminará el gasto que se anotó en tu cuenta.'
                          : 'El pendiente de la deuda se recalculará.',
                        confirmLabel: 'Eliminar',
                      })
                      if (ok)
                        await attempt(
                          () => call('debts.deletePayment', { id: p.id }),
                          'Pago eliminado',
                        )
                    },
                  },
                ]}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function PaymentDialog({ debt, onClose }: { debt: DebtDTO; onClose(): void }) {
  const fmt = useMoney()
  const accounts = useAccounts()
  const { run, pending } = useMutation()
  const amount = useMoneyField(
    debt.monthlyPaymentCents > 0
      ? Math.min(debt.monthlyPaymentCents, debt.outstandingCents + debt.monthlyInterestCents)
      : null,
  )
  const [date, setDate] = useState(todayISO())
  const [manualInterest, setManualInterest] = useState(false)
  const interest = useMoneyField(0, { allowZero: true })
  const [registerExpense, setRegisterExpense] = useState(true)
  const [accountId, setAccountId] = useState(debt.accountId ? String(debt.accountId) : '')
  const [splitState, setSplit] = useState<{
    amount: number
    interestCents: number
    principalCents: number
  } | null>(null)
  const split = splitState && splitState.amount === amount.cents ? splitState : null
  const [touched, setTouched] = useState(false)

  const active = accounts.data?.filter((a) => !a.archived) ?? []
  const account = accountId || (active[0] ? String(active[0].id) : '')

  useEffect(() => {
    const cents = amount.cents
    if (cents === null || cents <= 0) return
    let live = true
    call('debts.suggestSplit', { debtId: debt.id, amountCents: cents }).then(
      (s) => live && setSplit({ amount: cents, ...s }),
      () => live && setSplit(null),
    )
    return () => {
      live = false
    }
  }, [amount.cents, debt.id])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (amount.error || (manualInterest && interest.error)) return
    const ok = await run(
      () =>
        call('debts.addPayment', {
          debtId: debt.id,
          date,
          amountCents: amount.cents!,
          interestCents: manualInterest ? interest.cents : null,
          accountId: registerExpense && account ? Number(account) : null,
        }),
      'Pago registrado',
    )
    if (ok) onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Pago de ${debt.name}`}
      description={`Quedan ${fmt(debt.outstandingCents)} por pagar.`}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Importe pagado" error={touched ? amount.error : undefined}>
            <MoneyInput autoFocus value={amount.text} onValueChange={amount.setText} />
          </Field>
          <Field label="Fecha">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        {split && !manualInterest && (
          <p className="text-muted-foreground text-sm">
            Según el tipo de interés:{' '}
            <span className="num text-foreground font-medium">{fmt(split.principalCents)}</span> de
            capital y{' '}
            <span className="num text-foreground font-medium">{fmt(split.interestCents)}</span> de
            intereses.
          </p>
        )}
        <label className="flex items-center justify-between gap-4">
          <span>Indicar los intereses a mano (los ves en el recibo del banco)</span>
          <Switch
            checked={manualInterest}
            onCheckedChange={setManualInterest}
            label="Indicar los intereses a mano"
          />
        </label>
        {manualInterest && (
          <Field label="Intereses de este pago" error={touched ? interest.error : undefined}>
            <MoneyInput value={interest.text} onValueChange={interest.setText} />
          </Field>
        )}
        <label className="flex items-start justify-between gap-4">
          <span>
            <span className="block">Anotar también el gasto en una cuenta</span>
            <span className="text-muted-foreground text-sm">
              Desactívalo si ya anotaste el pago en Movimientos.
            </span>
          </span>
          <Switch
            checked={registerExpense}
            onCheckedChange={setRegisterExpense}
            label="Anotar también el gasto en una cuenta"
          />
        </label>
        {registerExpense && (
          <Field label="Cuenta">
            <Select value={account} onChange={(e) => setAccountId(e.target.value)}>
              {active.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={pending}>
            Registrar pago
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function DebtDialog({ debt, onClose }: { debt: DebtDTO | null; onClose(): void }) {
  const accounts = useAccounts()
  const { run, pending } = useMutation()
  const [name, setName] = useState(debt?.name ?? '')
  const [lender, setLender] = useState(debt?.lender ?? '')
  const [kind, setKind] = useState<DebtKind>(debt?.kind ?? 'loan')
  const initial = useMoneyField(debt?.initialBalanceCents ?? null)
  const [rate, setRate] = useState(debt ? pctFmt.format(debt.interestRateBps / 100) : '')
  const payment = useMoneyField(debt?.monthlyPaymentCents ?? null, { allowZero: true })
  const [startDate, setStartDate] = useState(debt?.startDate ?? todayISO())
  const [dueDay, setDueDay] = useState(String(debt?.dueDay ?? 1))
  const [accountId, setAccountId] = useState(debt?.accountId ? String(debt.accountId) : '')
  const [notes, setNotes] = useState(debt?.notes ?? '')
  const [touched, setTouched] = useState(false)

  const bps = parseRate(rate)
  const day = Number(dueDay)
  const errors = {
    name: name.trim() ? undefined : 'Ponle un nombre.',
    initial: initial.error,
    rate: bps === null ? 'Escribe un porcentaje entre 0 y 100, por ejemplo 3,5.' : undefined,
    payment: payment.text.trim() === '' ? undefined : payment.error,
    day: Number.isInteger(day) && day >= 1 && day <= 31 ? undefined : 'Entre 1 y 31.',
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (Object.values(errors).some(Boolean)) return
    const input = {
      name: name.trim(),
      lender: lender.trim() || null,
      kind,
      initialBalanceCents: initial.cents!,
      interestRateBps: bps!,
      monthlyPaymentCents: payment.text.trim() ? (parseMoney(payment.text) ?? 0) : 0,
      startDate,
      dueDay: day,
      accountId: accountId ? Number(accountId) : null,
      notes: notes.trim() || null,
    }
    const ok = debt
      ? await run(() => call('debts.update', { ...input, id: debt.id }), 'Deuda actualizada')
      : await run(() => call('debts.create', input), 'Deuda creada')
    if (ok) onClose()
  }
  const show = (k: keyof typeof errors) => (touched ? errors[k] : undefined)

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={debt ? 'Editar deuda' : 'Nueva deuda'}
      size="lg"
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Nombre" error={show('name')}>
            <Input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Préstamo del coche"
              maxLength={60}
            />
          </Field>
          <Field label="Tipo">
            <Select value={kind} onChange={(e) => setKind(e.target.value as DebtKind)}>
              {DEBT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {DEBT_KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="A quién se lo debes (opcional)">
            <Input
              value={lender}
              onChange={(e) => setLender(e.target.value)}
              placeholder="Banco, familiar…"
              maxLength={60}
            />
          </Field>
          <Field
            label="Cantidad pendiente al empezar"
            error={show('initial')}
            hint="Lo que debías en la fecha de inicio."
          >
            <MoneyInput value={initial.text} onValueChange={initial.setText} />
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Interés anual (TIN, %)" error={show('rate')} hint="0 si no hay intereses.">
            <Input
              inputMode="decimal"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              placeholder="3,5"
            />
          </Field>
          <Field label="Cuota mensual" error={show('payment')}>
            <MoneyInput value={payment.text} onValueChange={payment.setText} />
          </Field>
          <Field label="Día de pago" error={show('day')}>
            <Input
              type="number"
              min={1}
              max={31}
              value={dueDay}
              onChange={(e) => setDueDay(e.target.value)}
            />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Fecha de inicio">
            <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="Cuenta desde la que pagas (opcional)">
            <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Sin indicar</option>
              {accounts.data
                ?.filter((a) => !a.archived)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </Select>
          </Field>
        </div>
        <Field label="Notas (opcional)">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
        </Field>
        <div className={cn('flex justify-end gap-2 pt-2')}>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={pending}>
            {debt ? 'Guardar cambios' : 'Crear deuda'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
