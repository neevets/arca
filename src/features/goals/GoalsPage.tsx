import { ChevronDown, Plus, Target } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { ColorName, IconName } from '@shared/contracts/define'
import type { GoalDTO } from '@shared/contracts/pots'
import { formatDate, formatFullDate, formatMonthOf } from '@shared/format'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/confirm'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input, Select } from '@/components/ui/input'
import { Badge, Progress, RowMenu } from '@/components/ui/misc'
import { EmptyState, ErrorNote, Loading, PageHeader } from '@/components/layout'
import { MoneyInput, useMoneyField } from '@/components/money'
import { IconPicker } from '@/components/pickers'
import { CategoryIcon } from '@/components/visuals'
import { call } from '@/lib/api'
import { useAccounts } from '@/lib/data'
import { useMoney } from '@/lib/format'
import { undoAction, useMutation, useQuery } from '@/lib/hooks'
import { cn } from '@/lib/utils'
import { PotHistory, PotMovementDialog } from '../emergency/PotMovements'

export function GoalsPage() {
  const [showArchived, setShowArchived] = useState(false)
  const { data, error, loading } = useQuery(`goals:${showArchived}`, () =>
    call('pots.goals', { includeArchived: showArchived }),
  )
  const [editing, setEditing] = useState<GoalDTO | 'new' | null>(null)

  if (error) return <ErrorNote message={error.message} />
  if (!data) return loading ? <Loading /> : null

  const active = data.filter((g) => !g.archived)
  const archived = data.filter((g) => g.archived)

  return (
    <>
      <PageHeader
        title="Objetivos de ahorro"
        description="Lo apartado sigue en tus cuentas, pero no cuenta como disponible para gastar."
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus /> Nuevo objetivo
          </Button>
        }
      />
      {active.length === 0 ? (
        <EmptyState
          icon={Target}
          title="Crea tu primer objetivo"
          text="Unas vacaciones, la entrada de un piso, un ordenador… Te diremos cuánto apartar al mes y cuándo lo conseguirás."
          action={<Button onClick={() => setEditing('new')}>Nuevo objetivo</Button>}
        />
      ) : (
        <ul className="flex flex-col gap-4">
          {active.map((g) => (
            <GoalItem key={g.id} goal={g} onEdit={() => setEditing(g)} />
          ))}
        </ul>
      )}

      <div className="mt-6">
        <button
          onClick={() => setShowArchived(!showArchived)}
          className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm font-medium"
          aria-expanded={showArchived}
        >
          <ChevronDown className={cn('size-4', showArchived && 'rotate-180')} aria-hidden />
          {showArchived ? 'Ocultar objetivos archivados' : 'Ver objetivos archivados'}
        </button>
        {showArchived && (
          <ul className="mt-3 flex flex-col gap-4">
            {archived.length === 0 && (
              <li className="text-muted-foreground text-sm">No hay objetivos archivados.</li>
            )}
            {archived.map((g) => (
              <GoalItem key={g.id} goal={g} onEdit={() => setEditing(g)} />
            ))}
          </ul>
        )}
      </div>

      {editing && (
        <GoalDialog goal={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
    </>
  )
}

function GoalItem({ goal: g, onEdit }: { goal: GoalDTO; onEdit(): void }) {
  const fmt = useMoney()
  const { attempt } = useMutation()
  const [moving, setMoving] = useState<'in' | 'out' | null>(null)
  const [open, setOpen] = useState(false)

  const archive = async () => {
    if (!g.archived && g.balanceCents > 0) {
      const ok = await confirm({
        title: `¿Archivar «${g.name}»?`,
        message: `Los ${fmt(g.balanceCents)} apartados volverán a estar disponibles para gastar.`,
        confirmLabel: 'Archivar',
        tone: 'primary',
      })
      if (!ok) return
    }
    await attempt(() => call('pots.setGoalArchived', { id: g.id, archived: !g.archived }), {
      message: g.archived ? 'Objetivo recuperado' : 'Objetivo archivado',
      detail: g.name,
      action: undoAction(() => call('pots.setGoalArchived', { id: g.id, archived: g.archived }), {
        done: 'Cambio deshecho',
      }),
    })
  }
  const remove = async () => {
    const ok = await confirm({
      title: `¿Eliminar «${g.name}»?`,
      message:
        'Se borrará el objetivo y su historial. El dinero apartado volverá a estar disponible.',
      confirmLabel: 'Eliminar',
    })
    if (ok) await attempt(() => call('pots.deleteGoal', { id: g.id }), 'Objetivo eliminado')
  }

  let forecast: string
  if (g.completed) forecast = '¡Conseguido!'
  else if (g.targetDate && g.requiredMonthlyCents !== null)
    forecast = `Para llegar el ${formatFullDate(g.targetDate)} necesitas apartar ${fmt(g.requiredMonthlyCents)} al mes.`
  else if (g.estimatedDate)
    forecast = `A este ritmo lo conseguirás hacia ${formatMonthOf(g.estimatedDate)}.`
  else
    forecast = 'Aparta dinero o indica una aportación mensual para estimar cuándo lo conseguirás.'

  return (
    <li className="bg-surface rounded-xl border px-5 py-4">
      <div className="flex items-start gap-4">
        <CategoryIcon icon={g.icon} color={g.color} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="flex items-center gap-2 font-semibold">
              {g.name}
              {g.completed && <Badge tone="positive">Conseguido</Badge>}
              {!g.completed && g.onTrack === false && <Badge tone="warning">Vas con retraso</Badge>}
              {g.archived && <Badge>Archivado</Badge>}
            </h2>
            <p className="num">
              <span className="text-lg font-semibold">{fmt(g.balanceCents)}</span>
              <span className="text-muted-foreground"> de {fmt(g.targetCents)}</span>
            </p>
          </div>
          <div className="mt-3">
            <Progress value={g.progress} label={`Progreso de ${g.name}`} />
          </div>
          <p className="text-muted-foreground mt-2 text-sm">
            {forecast}
            {g.plannedMonthlyCents && !g.completed
              ? ` Aportación prevista: ${fmt(g.plannedMonthlyCents)} al mes.`
              : ''}
            {g.targetDate && !g.requiredMonthlyCents && !g.completed
              ? ` Fecha límite: ${formatDate(g.targetDate)}.`
              : ''}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {!g.archived && (
              <>
                <Button size="sm" onClick={() => setMoving('in')}>
                  Apartar
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setMoving('out')}
                  disabled={g.balanceCents <= 0}
                >
                  Retirar
                </Button>
              </>
            )}
            <Button size="sm" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
              {open ? 'Ocultar historial' : 'Ver historial'}
            </Button>
          </div>
          {open && (
            <div className="mt-3 border-t pt-2">
              <PotHistory
                potId={g.id}
                emptyText="Todavía no has apartado dinero para este objetivo."
              />
            </div>
          )}
        </div>
        <RowMenu
          label={`Acciones de ${g.name}`}
          actions={[
            { label: 'Editar', onSelect: onEdit },
            { label: g.archived ? 'Recuperar' : 'Archivar', onSelect: () => void archive() },
            { label: 'Eliminar', danger: true, onSelect: () => void remove() },
          ]}
        />
      </div>
      {moving && (
        <PotMovementDialog
          potId={g.id}
          title={g.name}
          initial={moving}
          balanceCents={g.balanceCents}
          onClose={() => setMoving(null)}
        />
      )}
    </li>
  )
}

function GoalDialog({ goal, onClose }: { goal: GoalDTO | null; onClose(): void }) {
  const accounts = useAccounts()
  const { run, pending } = useMutation()
  const [name, setName] = useState(goal?.name ?? '')
  const target = useMoneyField(goal?.targetCents ?? null)
  const [date, setDate] = useState(goal?.targetDate ?? '')
  const planned = useMoneyField(goal?.plannedMonthlyCents ?? null)
  const [accountId, setAccountId] = useState(goal?.accountId ? String(goal.accountId) : '')
  // Colors are no longer chosen in the interface; the stored value is kept.
  const color: ColorName = goal?.color ?? 'sky'
  const [icon, setIcon] = useState<IconName>(goal?.icon ?? 'piggy-bank')
  const [touched, setTouched] = useState(false)

  const nameError = name.trim() ? undefined : 'Ponle un nombre.'
  const plannedError = planned.text.trim() ? planned.error : undefined
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (nameError || target.error || plannedError) return
    const input = {
      name: name.trim(),
      targetCents: target.cents!,
      targetDate: date || null,
      plannedMonthlyCents: planned.text.trim() ? planned.cents : null,
      accountId: accountId ? Number(accountId) : null,
      color,
      icon,
    }
    const ok = goal
      ? await run(() => call('pots.updateGoal', { ...input, id: goal.id }), 'Objetivo actualizado')
      : await run(() => call('pots.createGoal', input), 'Objetivo creado')
    if (ok) onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={goal ? 'Editar objetivo' : 'Nuevo objetivo'}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="¿Para qué ahorras?" error={touched ? nameError : undefined}>
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Cantidad objetivo" error={touched ? target.error : undefined}>
            <MoneyInput value={target.text} onValueChange={target.setText} />
          </Field>
          <Field label="Fecha límite (opcional)">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Aportación mensual prevista (opcional)"
            error={touched ? plannedError : undefined}
          >
            <MoneyInput value={planned.text} onValueChange={planned.setText} />
          </Field>
          <Field label="Cuenta donde lo guardas (opcional)">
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
        <IconPicker value={icon} onChange={setIcon} />
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={pending}>
            {goal ? 'Guardar cambios' : 'Crear objetivo'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
