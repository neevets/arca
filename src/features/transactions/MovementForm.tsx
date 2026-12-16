import { ChevronDown, Wallet } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { TransactionDTO } from '@shared/contracts/transactions'
import { todayISO } from '@shared/dates'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input, Select, Textarea } from '@/components/ui/input'
import { Segmented } from '@/components/ui/misc'
import { EmptyState } from '@/components/layout'
import { MoneyInput, useMoneyField } from '@/components/money'
import { CategoryIcon } from '@/components/visuals'
import { call } from '@/lib/api'
import { categoryOptions, useAccounts, useCategories } from '@/lib/data'
import { useMutation, useQuery } from '@/lib/hooks'
import { useUi, type QuickAddKind } from '@/lib/store'
import { cn } from '@/lib/utils'
import { announceCreated, announceUpdated } from './feedback'

const LAST_ACCOUNT = 'arca.lastAccount'

interface Props {
  initialKind: QuickAddKind
  /** Movement to edit (for a transfer, either of its two legs). */
  editing?: TransactionDTO
  onDone(): void
}

const KIND_OPTIONS: { value: QuickAddKind; label: string }[] = [
  { value: 'expense', label: 'Gasto' },
  { value: 'income', label: 'Ingreso' },
  { value: 'transfer', label: 'Transferencia' },
]

export function MovementForm({ initialKind, editing, onDone }: Props) {
  const navigate = useUi((s) => s.navigate)
  const toast = useUi((s) => s.toast)
  const { run, pending } = useMutation()
  const accounts = useAccounts()
  const categories = useCategories()
  const amountRef = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  // Enter pressed before the accounts arrive is kept and applied once they load.
  const queuedSubmit = useRef(false)

  const transferFrom =
    editing?.kind === 'transfer'
      ? editing.amountCents < 0
        ? editing.accountId
        : editing.counterpartAccountId
      : null
  const transferTo =
    editing?.kind === 'transfer'
      ? editing.amountCents < 0
        ? editing.counterpartAccountId
        : editing.accountId
      : null

  const [kind, setKind] = useState<QuickAddKind>(initialKind)
  const amount = useMoneyField(editing ? Math.abs(editing.amountCents) : null)
  const [accountId, setAccountId] = useState<number | null>(
    transferFrom ?? editing?.accountId ?? null,
  )
  const [toAccountId, setToAccountId] = useState<number | null>(transferTo)
  const [categoryId, setCategoryId] = useState<number | null>(editing?.categoryId ?? null)
  const [date, setDate] = useState(editing?.date ?? todayISO())
  const [description, setDescription] = useState(editing?.description ?? '')
  const [notes, setNotes] = useState(editing?.notes ?? '')
  const [showMore, setShowMore] = useState(Boolean(editing?.notes))
  const [touched, setTouched] = useState(false)

  const active = useMemo(() => (accounts.data ?? []).filter((a) => !a.archived), [accounts.data])

  // Defaults: the last account used and, for transfers, a different one as destination.
  const defaultAccountId = useMemo(() => {
    const last = Number(localStorage.getItem(LAST_ACCOUNT))
    return active.find((a) => a.id === last)?.id ?? active[0]?.id ?? null
  }, [active])
  const fromId = accountId ?? defaultAccountId
  const toId = toAccountId ?? active.find((a) => a.id !== fromId)?.id ?? null

  useEffect(() => amountRef.current?.focus(), [kind])

  const movementKind = kind === 'transfer' ? null : kind
  const suggestions = useQuery(`recent:${movementKind}`, () =>
    movementKind
      ? call('transactions.recentDescriptions', { kind: movementKind })
      : Promise.resolve([]),
  )
  const options = useMemo(
    () => (movementKind ? categoryOptions(categories.data, movementKind) : []),
    [categories.data, movementKind],
  )
  const selected = options.find((o) => o.id === categoryId)
  const parentId = selected ? (selected.category.parentId ?? selected.id) : null
  const [allCategories, setAllCategories] = useState(false)
  // Most used first; the rest is one click away so the form stays short.
  const topLevel = useMemo(() => {
    const parents = options.filter((o) => o.depth === 0)
    const usage = (id: number) =>
      options
        .filter((o) => o.id === id || o.category.parentId === id)
        .reduce((s, o) => s + o.category.usageCount, 0)
    return [...parents].sort(
      (a, b) => usage(b.id) - usage(a.id) || a.category.sortOrder - b.category.sortOrder,
    )
  }, [options])
  const VISIBLE = 8
  const shownTopLevel = allCategories
    ? topLevel
    : topLevel.filter((o, i) => i < VISIBLE || o.id === parentId)
  const children = options.filter(
    (o) => o.category.parentId !== null && o.category.parentId === parentId,
  )

  const changeKind = (k: QuickAddKind) => {
    setKind(k)
    setCategoryId(null)
  }

  const onDescription = (value: string) => {
    setDescription(value)
    const match = suggestions.data?.find((s) => s.description === value)
    if (match && categoryId === null && match.categoryId !== null) setCategoryId(match.categoryId)
  }

  const errors = {
    amount: amount.error,
    account: fromId === null ? 'Elige una cuenta.' : undefined,
    to:
      kind === 'transfer'
        ? toId === null
          ? 'Elige la cuenta de destino.'
          : toId === fromId
            ? 'Elige dos cuentas distintas.'
            : undefined
        : undefined,
    date: date ? undefined : 'Elige una fecha.',
  }
  const hasErrors = Object.values(errors).some(Boolean)

  useEffect(() => {
    if (queuedSubmit.current && accounts.data) {
      queuedSubmit.current = false
      formRef.current?.requestSubmit()
    }
  }, [accounts.data])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!accounts.data) {
      queuedSubmit.current = true
      return
    }
    setTouched(true)
    if (hasErrors || amount.cents === null || fromId === null) return
    const base = {
      amountCents: amount.cents,
      date,
      description: description.trim(),
      notes: notes.trim() || null,
    }
    localStorage.setItem(LAST_ACCOUNT, String(fromId))

    if (kind === 'transfer') {
      const input = { ...base, fromAccountId: fromId, toAccountId: toId! }
      const saved = editing?.transferId
        ? await run(() =>
            call('transactions.updateTransfer', { ...input, transferId: editing.transferId! }),
          )
        : await run(() => call('transactions.createTransfer', input))
      if (!saved) return
      if (editing) announceUpdated(editing, saved)
      else announceCreated(saved)
      onDone()
      return
    }

    const input = { ...base, kind, accountId: fromId, categoryId }
    if (editing) {
      const saved = await run(() => call('transactions.update', { ...input, id: editing.id }))
      if (!saved) return
      announceUpdated(editing, saved)
      onDone()
      return
    }
    const result = await run(() => call('transactions.create', input))
    if (!result) return
    announceCreated(result.transaction)
    for (const a of result.budgetAlerts) {
      toast(
        a.exceeded
          ? `Has superado el presupuesto de ${a.categoryName} (${a.percent} %).`
          : `Llevas el ${a.percent} % del presupuesto de ${a.categoryName}.`,
        a.exceeded ? 'error' : 'warning',
      )
    }
    onDone()
  }

  if (accounts.data && active.length === 0) {
    return (
      <EmptyState
        icon={Wallet}
        title="Primero crea una cuenta"
        text="Para anotar movimientos necesitas al menos una cuenta: el banco, el efectivo de la cartera…"
        action={
          <Button
            onClick={() => {
              onDone()
              navigate('accounts')
            }}
          >
            Ir a Cuentas
          </Button>
        }
      />
    )
  }

  const kindLocked = editing !== undefined
  const show = (k: keyof typeof errors) => (touched ? errors[k] : undefined)

  return (
    <form ref={formRef} onSubmit={submit} className="flex flex-col gap-5" aria-label="Movimiento">
      {!kindLocked && (
        <Segmented
          label="Tipo de movimiento"
          value={kind}
          onChange={changeKind}
          options={KIND_OPTIONS}
        />
      )}

      <Field label="Importe" error={show('amount')}>
        <MoneyInput ref={amountRef} size="lg" value={amount.text} onValueChange={amount.setText} />
      </Field>

      {kind !== 'transfer' && options.length > 0 && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Categoría</legend>
          <div className="flex flex-wrap gap-2">
            {shownTopLevel.map((o) => (
              <CategoryChip
                key={o.id}
                active={parentId === o.id}
                onClick={() =>
                  setCategoryId(parentId === o.id && categoryId === o.id ? null : o.id)
                }
                label={o.category.name}
              >
                <CategoryIcon icon={o.category.icon} color={o.category.color} size="sm" />
              </CategoryChip>
            ))}
            {topLevel.length > VISIBLE && (
              <button
                type="button"
                onClick={() => setAllCategories(!allCategories)}
                className="text-primary hover:bg-surface-muted h-10 rounded-lg px-3 text-sm font-medium"
                aria-expanded={allCategories}
              >
                {allCategories ? 'Ver menos' : `Ver todas (${topLevel.length})`}
              </button>
            )}
          </div>
          {children.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2 border-l-2 pl-3">
              {children.map((o) => (
                <CategoryChip
                  key={o.id}
                  active={categoryId === o.id}
                  onClick={() => setCategoryId(categoryId === o.id ? parentId : o.id)}
                  label={o.category.name}
                />
              ))}
            </div>
          )}
        </fieldset>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label={kind === 'transfer' ? 'Desde' : 'Cuenta'} error={show('account')}>
          <Select value={fromId ?? ''} onChange={(e) => setAccountId(Number(e.target.value))}>
            {active.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </Field>
        {kind === 'transfer' ? (
          <Field label="Hacia" error={show('to')}>
            <Select value={toId ?? ''} onChange={(e) => setToAccountId(Number(e.target.value))}>
              <option value="" disabled>
                Elige una cuenta
              </option>
              {active.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <Field label="Fecha" error={show('date')}>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        )}
      </div>

      {kind === 'transfer' && (
        <p className="text-muted-foreground -mt-2 text-sm">
          Mover dinero entre tus cuentas no cuenta como ingreso ni como gasto.
        </p>
      )}

      <Field label="Descripción (opcional)">
        <Input
          value={description}
          onChange={(e) => onDescription(e.target.value)}
          list="movement-suggestions"
          placeholder={
            kind === 'expense'
              ? 'Supermercado, farmacia…'
              : kind === 'income'
                ? 'Nómina, venta…'
                : 'Retirada de efectivo…'
          }
          maxLength={200}
        />
      </Field>
      <datalist id="movement-suggestions">
        {suggestions.data?.map((s) => (
          <option key={s.description} value={s.description} />
        ))}
      </datalist>

      {!showMore ? (
        <button
          type="button"
          onClick={() => setShowMore(true)}
          className="text-primary flex items-center gap-1 self-start text-sm font-medium hover:underline"
        >
          <ChevronDown className="size-4" aria-hidden />{' '}
          {kind === 'transfer' ? 'Fecha y notas' : 'Añadir notas'}
        </button>
      ) : (
        <div className="flex flex-col gap-3">
          {kind === 'transfer' && (
            <Field label="Fecha" error={show('date')}>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          )}
          <Field label="Notas">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
          </Field>
        </div>
      )}

      <div className="bg-surface sticky -bottom-5 -mx-6 -mb-5 flex justify-end gap-2 border-t px-6 py-4">
        <Button variant="secondary" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          {editing
            ? 'Guardar cambios'
            : kind === 'expense'
              ? 'Guardar gasto'
              : kind === 'income'
                ? 'Guardar ingreso'
                : 'Guardar transferencia'}
        </Button>
      </div>
    </form>
  )
}

function CategoryChip({
  active,
  onClick,
  label,
  children,
}: {
  active: boolean
  onClick(): void
  label: string
  children?: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      // Enter saves the movement also after picking a category (Space selects it).
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.form?.requestSubmit()
        }
      }}
      className={cn(
        'bg-surface flex h-10 items-center gap-2 rounded-lg border pr-3 text-sm',
        children ? 'pl-1.5' : 'pl-3',
        active
          ? 'border-brand bg-brand-soft text-foreground font-medium'
          : 'hover:bg-surface-muted',
      )}
    >
      {children}
      {label}
    </button>
  )
}
