import { ChevronDown, Plus, Wallet } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import {
  ACCOUNT_TYPES,
  ADJUSTMENT_REASONS,
  type AccountDTO,
  type AccountType,
  type AdjustmentReason,
} from '@shared/contracts/accounts'
import type { ColorName } from '@shared/contracts/define'
import { todayISO } from '@shared/dates'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/confirm'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input, Select, Textarea } from '@/components/ui/input'
import { Badge, RowMenu, Segmented, Switch } from '@/components/ui/misc'
import { EmptyState, ErrorNote, Loading, PageHeader } from '@/components/layout'
import { MoneyInput, useMoneyField } from '@/components/money'
import { call } from '@/lib/api'
import { useAccounts } from '@/lib/data'
import { useMoney } from '@/lib/format'
import { undoAction, useMutation } from '@/lib/hooks'
import { ACCOUNT_TYPE_LABEL, ADJUSTMENT_LABEL } from '@/lib/labels'
import { useUi } from '@/lib/store'
import { cn } from '@/lib/utils'

export function AccountsPage() {
  const { data, error, loading } = useAccounts(true)
  const fmt = useMoney()
  const navigate = useUi((s) => s.navigate)
  const openQuickAdd = useUi((s) => s.openQuickAdd)
  const { run } = useMutation()
  const [editing, setEditing] = useState<AccountDTO | 'new' | null>(null)
  const [adjusting, setAdjusting] = useState<AccountDTO | null>(null)
  const [showArchived, setShowArchived] = useState(false)

  if (error) return <ErrorNote message={error.message} />
  if (!data) return loading ? <Loading /> : null

  const active = data.filter((a) => !a.archived)
  const archived = data.filter((a) => a.archived)
  const total = active.reduce((s, a) => s + a.balanceCents, 0)

  const move = async (index: number, dir: -1 | 1) => {
    const ids = active.map((a) => a.id)
    const j = index + dir
    if (j < 0 || j >= ids.length) return
    ;[ids[index], ids[j]] = [ids[j]!, ids[index]!]
    await run(() => call('accounts.reorder', { ids }))
  }

  const remove = async (a: AccountDTO) => {
    const ok = await confirm({
      title: `¿Eliminar «${a.name}»?`,
      message:
        'Solo se pueden eliminar cuentas sin movimientos. Si ya tiene historial, archívala: dejará de aparecer pero conservarás sus datos.',
      confirmLabel: 'Eliminar',
    })
    if (ok) await run(() => call('accounts.delete', { id: a.id }), 'Cuenta eliminada')
  }

  const row = (a: AccountDTO, index: number) => (
    <li key={a.id} className="flex items-center gap-4 px-5 py-4">
      <button
        className="min-w-0 flex-1 text-left underline-offset-4 hover:underline"
        onClick={() => navigate('transactions', { accountId: a.id })}
      >
        <p className="truncate font-medium">{a.name}</p>
        <p className="text-muted-foreground text-sm">
          {ACCOUNT_TYPE_LABEL[a.type]}
          {!a.isLiquid && ', no disponible para gastar'}
        </p>
      </button>
      {a.archived && <Badge>Archivada</Badge>}
      <span className={cn('num text-lg font-semibold', a.balanceCents < 0 && 'text-danger')}>
        {fmt(a.balanceCents)}
      </span>
      <RowMenu
        label={`Acciones de ${a.name}`}
        actions={[
          {
            label: 'Ver movimientos',
            onSelect: () => navigate('transactions', { accountId: a.id }),
          },
          { label: 'Editar', onSelect: () => setEditing(a) },
          { label: 'Ajustar saldo', onSelect: () => setAdjusting(a), hidden: a.archived },
          {
            label: 'Subir',
            onSelect: () => void move(index, -1),
            hidden: a.archived || index === 0,
          },
          {
            label: 'Bajar',
            onSelect: () => void move(index, 1),
            hidden: a.archived || index === active.length - 1,
          },
          {
            label: a.archived ? 'Recuperar' : 'Archivar',
            onSelect: () =>
              void run(() => call('accounts.setArchived', { id: a.id, archived: !a.archived }), {
                message: a.archived ? 'Cuenta recuperada' : 'Cuenta archivada',
                detail: a.name,
                action: undoAction(
                  () => call('accounts.setArchived', { id: a.id, archived: a.archived }),
                  { done: 'Cambio deshecho' },
                ),
              }),
          },
          { label: 'Eliminar', danger: true, onSelect: () => void remove(a) },
        ]}
      />
    </li>
  )

  return (
    <>
      <PageHeader
        title="Cuentas"
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => openQuickAdd('transfer')}
              disabled={active.length < 2}
            >
              Transferir entre cuentas
            </Button>
            <Button onClick={() => setEditing('new')}>
              <Plus /> Nueva cuenta
            </Button>
          </>
        }
      />

      {active.length === 0 ? (
        <EmptyState
          icon={Wallet}
          title="Añade tu primera cuenta"
          text="Por ejemplo, tu cuenta del banco o el efectivo de la cartera, con el saldo que tienen hoy."
          action={<Button onClick={() => setEditing('new')}>Nueva cuenta</Button>}
        />
      ) : (
        <div className="bg-surface rounded-xl border">
          <ul className="divide-y">{active.map(row)}</ul>
          <div className="bg-surface-muted/50 flex items-center justify-between rounded-b-xl border-t px-5 py-3">
            <span className="text-muted-foreground">Total en cuentas</span>
            <span className="num text-lg font-semibold">{fmt(total)}</span>
          </div>
        </div>
      )}

      {archived.length > 0 && (
        <div className="mt-6">
          <button
            onClick={() => setShowArchived(!showArchived)}
            className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm font-medium"
            aria-expanded={showArchived}
          >
            <ChevronDown className={cn('size-4', showArchived && 'rotate-180')} aria-hidden />
            Cuentas archivadas ({archived.length})
          </button>
          {showArchived && (
            <ul className="bg-surface mt-3 divide-y rounded-xl border">{archived.map(row)}</ul>
          )}
        </div>
      )}

      {editing && (
        <AccountDialog
          account={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {adjusting && <AdjustDialog account={adjusting} onClose={() => setAdjusting(null)} />}
    </>
  )
}

function AccountDialog({ account, onClose }: { account: AccountDTO | null; onClose(): void }) {
  const { run, pending } = useMutation()
  const [name, setName] = useState(account?.name ?? '')
  const [type, setType] = useState<AccountType>(account?.type ?? 'checking')
  const [isLiquid, setIsLiquid] = useState(account?.isLiquid ?? true)
  // Colors are no longer chosen in the interface; the stored value is kept.
  const color: ColorName = account?.color ?? 'blue'
  const opening = useMoneyField(0, { allowNegative: true, allowZero: true })
  const [date, setDate] = useState(todayISO())
  const [touched, setTouched] = useState(false)

  const nameError = name.trim() ? undefined : 'Ponle un nombre a la cuenta.'
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (nameError || (!account && opening.error)) return
    const base = { name: name.trim(), type, isLiquid, color }
    const ok = account
      ? await run(() => call('accounts.update', { ...base, id: account.id }), 'Cuenta actualizada')
      : await run(
          () =>
            call('accounts.create', {
              ...base,
              openingBalanceCents: opening.cents ?? 0,
              openingDate: date,
            }),
          'Cuenta creada',
        )
    if (ok) onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={account ? 'Editar cuenta' : 'Nueva cuenta'}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Nombre" error={touched ? nameError : undefined}>
          <Input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Banco, cartera, hucha…"
            maxLength={60}
          />
        </Field>
        <Field label="Tipo">
          <Select
            value={type}
            onChange={(e) => {
              const t = e.target.value as AccountType
              setType(t)
              if (!account) setIsLiquid(t !== 'deposit')
            }}
          >
            {ACCOUNT_TYPES.map((t) => (
              <option key={t} value={t}>
                {ACCOUNT_TYPE_LABEL[t]}
              </option>
            ))}
          </Select>
        </Field>
        {!account && (
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Saldo actual"
              error={touched ? opening.error : undefined}
              hint="Puede ser negativo si estás en descubierto."
            >
              <MoneyInput value={opening.text} onValueChange={opening.setText} />
            </Field>
            <Field label="A fecha de">
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          </div>
        )}
        <label className="flex items-start justify-between gap-4">
          <span>
            <span className="block">Dinero disponible para gastar</span>
            <span className="text-muted-foreground text-sm">
              Desactívalo en depósitos a plazo o dinero que no puedes usar en el día a día.
            </span>
          </span>
          <Switch
            checked={isLiquid}
            onCheckedChange={setIsLiquid}
            label="Dinero disponible para gastar"
          />
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={pending}>
            {account ? 'Guardar cambios' : 'Crear cuenta'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function AdjustDialog({ account, onClose }: { account: AccountDTO; onClose(): void }) {
  const fmt = useMoney()
  const { attempt, pending } = useMutation()
  const [mode, setMode] = useState<'set' | 'delta'>('set')
  const amount = useMoneyField(mode === 'set' ? account.balanceCents : null, {
    allowNegative: true,
    allowZero: true,
  })
  const [reason, setReason] = useState<AdjustmentReason>('error')
  const [date, setDate] = useState(todayISO())
  const [notes, setNotes] = useState('')
  const [touched, setTouched] = useState(false)

  const diff =
    amount.cents === null
      ? null
      : mode === 'set'
        ? amount.cents - account.balanceCents
        : amount.cents
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (amount.error || amount.cents === null) return
    const ok = await attempt(
      () =>
        call('accounts.adjustBalance', {
          accountId: account.id,
          mode,
          amountCents: amount.cents!,
          reason,
          date,
          notes: notes.trim() || null,
        }),
      'Saldo ajustado',
    )
    if (ok) onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Ajustar saldo de ${account.name}`}
      description="El ajuste queda registrado en el historial como un movimiento propio. No cuenta como ingreso ni gasto."
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Segmented
          label="Modo de ajuste"
          value={mode}
          onChange={(m) => {
            setMode(m)
            amount.reset(m === 'set' ? account.balanceCents : null)
          }}
          options={[
            { value: 'set', label: 'Fijar el saldo real' },
            { value: 'delta', label: 'Sumar o restar' },
          ]}
        />
        <Field
          label={
            mode === 'set' ? 'Saldo real de la cuenta' : 'Cantidad (usa el signo menos para restar)'
          }
          error={touched ? amount.error : undefined}
          hint={
            diff !== null && diff !== 0
              ? `Saldo actual: ${fmt(account.balanceCents)}. Cambio: ${fmt(diff, { signed: true })}.`
              : `Saldo actual: ${fmt(account.balanceCents)}.`
          }
        >
          <MoneyInput autoFocus value={amount.text} onValueChange={amount.setText} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Motivo">
            <Select value={reason} onChange={(e) => setReason(e.target.value as AdjustmentReason)}>
              {ADJUSTMENT_REASONS.map((r) => (
                <option key={r} value={r}>
                  {ADJUSTMENT_LABEL[r]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Fecha">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label="Notas (opcional)">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={pending}>
            Ajustar saldo
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
