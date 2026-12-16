import { AlertTriangle, ArrowRight, CalendarClock, Wallet } from 'lucide-react'
import { useState } from 'react'
import { currentMonth } from '@shared/dates'
import { formatDate, formatPercent } from '@shared/format'
import { Button } from '@/components/ui/button'
import { Badge, Progress } from '@/components/ui/misc'
import { FlowsChart, NetWorthChart } from '@/components/charts'
import {
  CategoryBars,
  EmptyState,
  ErrorNote,
  Loading,
  MonthPicker,
  Panel,
  Stat,
} from '@/components/layout'
import { ColorDot } from '@/components/visuals'
import { call } from '@/lib/api'
import { useMoney } from '@/lib/format'
import { useQuery } from '@/lib/hooks'
import { useUi } from '@/lib/store'
import { cn } from '@/lib/utils'

function greeting(): string {
  const h = new Date().getHours()
  return h < 13 ? 'Buenos días' : h < 21 ? 'Buenas tardes' : 'Buenas noches'
}

export function DashboardPage() {
  const thisMonth = currentMonth()
  const [month, setMonth] = useState(thisMonth)
  const { data, error, loading } = useQuery(`dashboard:${month}`, () =>
    call('dashboard.summary', { month }),
  )
  const userName = useQuery('settings', () => call('settings.get')).data?.userName
  const fmt = useMoney()
  const navigate = useUi((s) => s.navigate)
  const openQuickAdd = useUi((s) => s.openQuickAdd)

  if (error) return <ErrorNote message={error.message} />
  if (!data) return loading ? <Loading /> : null

  const isCurrent = month === thisMonth

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-semibold tracking-tight">
          {greeting()}
          {userName ? `, ${userName}` : ''}
        </h1>
        <MonthPicker month={month} onChange={setMonth} max={thisMonth} />
      </header>

      {/* The most important figure: how much can be spent without touching money set aside. */}
      <section aria-labelledby="available-title" className="bg-surface rounded-xl border px-7 py-6">
        <p id="available-title" className="text-muted-foreground text-base">
          Disponible para gastar
        </p>
        <p
          className={cn(
            'num text-hero mt-1 leading-tight font-semibold tracking-tight',
            data.availableCents < 0 && 'text-danger',
          )}
        >
          {fmt(data.availableCents)}
        </p>
        <p className="num text-muted-foreground mt-3 flex flex-wrap items-baseline gap-x-2 text-sm">
          <span>
            <span className="text-foreground font-medium">{fmt(data.liquidCents)}</span> en cuentas
          </span>
          <span aria-hidden>−</span>
          <span>
            <span className="text-foreground font-medium">{fmt(data.reservedCents)}</span> apartado
            para el fondo y objetivos
          </span>
          <span aria-hidden>=</span>
          <span>disponible</span>
        </p>
        {data.overReserved && (
          <p
            role="alert"
            className="bg-warning-soft text-warning mt-4 flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            Tienes apartado más dinero del que hay en tus cuentas. Retira parte del fondo de
            emergencia o de tus objetivos.
          </p>
        )}
        <div className="mt-6 grid grid-cols-2 gap-6 border-t pt-5 md:grid-cols-4">
          <Stat
            label="Patrimonio neto"
            value={fmt(data.netWorthCents)}
            hint={
              data.debtCents > 0
                ? `Con ${fmt(data.debtCents)} de deudas`
                : 'Todo lo que tienes menos lo que debes'
            }
          />
          <Stat
            label={isCurrent ? 'Ingresos este mes' : 'Ingresos del mes'}
            value={fmt(data.monthIncomeCents)}
          />
          <Stat
            label={isCurrent ? 'Gastos este mes' : 'Gastos del mes'}
            value={fmt(data.monthExpenseCents)}
          />
          <Stat
            label="Capacidad de ahorro"
            value={fmt(data.savingCapacityCents)}
            tone={data.savingCapacityCents < 0 ? 'danger' : undefined}
            hint={`Media de 3 meses: ${fmt(data.avgSavingCapacityCents)}`}
          />
        </div>
      </section>

      {!data.hasData && (
        <EmptyState
          icon={Wallet}
          title="Anota tu primer movimiento"
          text="Cada gasto e ingreso que anotes alimenta este resumen. Pulsa N en cualquier momento para anotar un gasto."
          action={<Button onClick={() => openQuickAdd('expense')}>Anotar un gasto</Button>}
          compact
        />
      )}

      {data.budgetAlerts.length > 0 && (
        <Panel
          title="Presupuestos a vigilar"
          action={<LinkButton onClick={() => navigate('budgets')}>Ver presupuestos</LinkButton>}
        >
          <ul className="flex flex-col divide-y">
            {data.budgetAlerts.map((a) => (
              <li key={a.categoryId} className="flex items-center justify-between py-2.5">
                <span>{a.name}</span>
                <Badge tone={a.status === 'exceeded' ? 'danger' : 'warning'}>
                  {a.status === 'exceeded' ? `Superado: ${a.percent} %` : `${a.percent} % gastado`}
                </Badge>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel
          title="Cuentas"
          action={<LinkButton onClick={() => navigate('accounts')}>Gestionar</LinkButton>}
        >
          {data.accounts.length === 0 ? (
            <p className="text-muted-foreground text-sm">Aún no tienes cuentas.</p>
          ) : (
            <ul className="flex flex-col divide-y">
              {data.accounts.map((a) => (
                <li key={a.id}>
                  <button
                    onClick={() => navigate('transactions', { accountId: a.id })}
                    className="hover:text-primary flex w-full items-center gap-3 py-2.5 text-left"
                  >
                    <ColorDot color={a.color} />
                    <span className="flex-1 truncate">{a.name}</span>
                    <span className={cn('num font-medium', a.balanceCents < 0 && 'text-danger')}>
                      {fmt(a.balanceCents)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title="Próximos pagos"
          action={<LinkButton onClick={() => navigate('bills')}>Ver calendario</LinkButton>}
        >
          {data.upcoming.length === 0 ? (
            <div className="text-muted-foreground flex items-center gap-3 py-2 text-sm">
              <CalendarClock className="size-5" aria-hidden />
              Nada en los próximos 30 días. Añade tus recibos en Facturas y recibos para verlos
              aquí.
            </div>
          ) : (
            <ul className="flex flex-col divide-y">
              {data.upcoming.slice(0, 6).map((u) => (
                <li
                  key={`${u.source}-${u.sourceId}-${u.dueDate}`}
                  className="flex items-center gap-3 py-2.5"
                >
                  <span
                    className={cn(
                      'num w-20 shrink-0 text-sm',
                      u.overdue ? 'text-danger font-medium' : 'text-muted-foreground',
                    )}
                  >
                    {u.overdue ? 'Vencido' : formatDate(u.dueDate)}
                  </span>
                  <span className="flex-1 truncate">{u.name}</span>
                  <span className="num font-medium">{fmt(u.amountCents)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel
        title="Fondo de emergencia"
        action={<LinkButton onClick={() => navigate('emergency')}>Abrir</LinkButton>}
      >
        {data.emergency.targetCents === 0 ? (
          <p className="text-muted-foreground text-sm">
            Anota tus gastos esenciales o indica cuánto necesitas al mes para calcular el objetivo
            del fondo.
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p>
                <span className="num text-lg font-semibold">
                  {fmt(data.emergency.balanceCents)}
                </span>
                <span className="text-muted-foreground"> de {fmt(data.emergency.targetCents)}</span>
              </p>
              <p className="text-muted-foreground text-sm">
                Cubre {data.emergency.monthsCovered.toLocaleString('es-ES')}{' '}
                {data.emergency.monthsCovered === 1 ? 'mes' : 'meses'} de gastos esenciales
              </p>
            </div>
            <Progress value={data.emergency.progress} label="Progreso del fondo de emergencia" />
          </div>
        )}
      </Panel>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Ingresos y gastos">
          <FlowsChart data={data.monthComparison} />
        </Panel>
        <Panel title="Evolución del patrimonio">
          <NetWorthChart data={data.netWorthHistory} />
        </Panel>
      </div>

      <Panel
        title="Gastos por categoría"
        action={
          data.monthIncomeCents > 0 ? (
            <span className="text-muted-foreground text-sm">
              Tasa de ahorro: {formatPercent(data.savingsRate)}
            </span>
          ) : undefined
        }
      >
        <CategoryBars
          items={data.expensesByCategory.map((c) => ({
            key: String(c.categoryId),
            name: c.name,
            color: c.color,
            amountCents: c.amountCents,
          }))}
          total={data.monthExpenseCents}
          emptyText="Sin gastos este mes."
        />
      </Panel>
    </div>
  )
}

function LinkButton({ onClick, children }: { onClick(): void; children: string }) {
  return (
    <Button variant="link" size="sm" onClick={onClick} className="gap-1">
      {children}
      <ArrowRight className="size-4" aria-hidden />
    </Button>
  )
}
