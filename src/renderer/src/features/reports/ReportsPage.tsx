import { Download, FileText } from 'lucide-react'
import { useState } from 'react'
import { addMonthsToMonth, currentMonth } from '@shared/dates'
import { formatMonth, formatPercent } from '@shared/format'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/misc'
import { FlowsChart, NetWorthChart } from '@/components/charts'
import { ErrorNote, Loading, PageHeader, Panel, Stat } from '@/components/layout'
import { ColorDot } from '@/components/visuals'
import { call } from '@/lib/api'
import { useMoney } from '@/lib/format'
import { useMutation, useQuery } from '@/lib/hooks'
import { useUi } from '@/lib/store'
import { cn } from '@/lib/utils'

type Preset = 'month' | 'year' | '12m' | 'custom'

function rangeFor(preset: Preset, custom: { from: string; to: string }) {
  const now = currentMonth()
  if (preset === 'month') return { from: now, to: now }
  if (preset === 'year') return { from: `${now.slice(0, 4)}-01`, to: now }
  if (preset === '12m') return { from: addMonthsToMonth(now, -11), to: now }
  return custom
}

function Change({
  now,
  before,
  inverse = false,
}: {
  now: number
  before: number
  inverse?: boolean
}) {
  const fmt = useMoney()
  if (before === 0 && now === 0) return null
  const diff = now - before
  const good = inverse ? diff < 0 : diff > 0
  return (
    <span
      className={cn(
        'num',
        diff === 0 ? 'text-muted-foreground' : good ? 'text-positive' : 'text-danger',
      )}
    >
      {diff === 0
        ? 'Igual que el periodo anterior'
        : `${fmt(diff, { signed: true })} frente al periodo anterior`}
    </span>
  )
}

export function ReportsPage() {
  const [preset, setPreset] = useState<Preset>('year')
  const [custom, setCustom] = useState({
    from: addMonthsToMonth(currentMonth(), -5),
    to: currentMonth(),
  })
  const range = rangeFor(preset, custom)
  const valid =
    range.from <= range.to && /^\d{4}-\d{2}$/.test(range.from) && /^\d{4}-\d{2}$/.test(range.to)
  const { data, error, loading } = useQuery(`report:${range.from}:${range.to}`, () =>
    valid ? call('reports.overview', range) : Promise.resolve(undefined),
  )
  const fmt = useMoney()
  const toast = useUi((s) => s.toast)
  const { run, pending } = useMutation()

  const label =
    range.from === range.to
      ? formatMonth(range.from)
      : `${formatMonth(range.from)} a ${formatMonth(range.to)}`

  const exportCsv = async () => {
    const res = await run(() => call('reports.exportCsv', range))
    if (res) toast('Informe exportado en CSV.')
  }
  const exportPdf = async () => {
    const res = await run(() =>
      call('reports.exportPdf', { suggestedName: `Informe Arca ${range.from} ${range.to}` }),
    )
    if (res) toast('Informe guardado en PDF.')
  }

  return (
    <>
      <PageHeader
        title="Informes"
        description={`Balance, flujo de dinero y evolución de tu patrimonio. Periodo: ${label}.`}
        actions={
          <>
            <Button variant="secondary" onClick={exportCsv} disabled={!data || pending}>
              <Download /> CSV
            </Button>
            <Button variant="secondary" onClick={exportPdf} disabled={!data || pending}>
              <FileText /> PDF
            </Button>
          </>
        }
      />

      <div className="no-print mb-6 flex flex-wrap items-center gap-3">
        <Segmented
          label="Periodo"
          value={preset}
          onChange={setPreset}
          options={[
            { value: 'month', label: 'Este mes' },
            { value: 'year', label: 'Este año' },
            { value: '12m', label: 'Últimos 12 meses' },
            { value: 'custom', label: 'Elegir' },
          ]}
        />
        {preset === 'custom' && (
          <div className="flex items-center gap-2">
            <Input
              type="month"
              aria-label="Desde el mes"
              className="w-44"
              value={custom.from}
              onChange={(e) => setCustom({ ...custom, from: e.target.value })}
            />
            <span className="text-muted-foreground">a</span>
            <Input
              type="month"
              aria-label="Hasta el mes"
              className="w-44"
              value={custom.to}
              onChange={(e) => setCustom({ ...custom, to: e.target.value })}
            />
          </div>
        )}
      </div>

      {!valid && <ErrorNote message="El mes de inicio debe ser anterior o igual al mes final." />}
      {error && <ErrorNote message={error.message} />}
      {valid && !data && loading && <Loading />}

      {data && (
        <div className="flex flex-col gap-6">
          <section
            className="bg-surface grid grid-cols-1 gap-6 rounded-xl border px-6 py-5 sm:grid-cols-2 lg:grid-cols-4"
            aria-label="Totales del periodo"
          >
            <Stat
              label="Ingresos"
              value={fmt(data.totals.incomeCents)}
              hint={<Change now={data.totals.incomeCents} before={data.previous.incomeCents} />}
            />
            <Stat
              label="Gastos"
              value={fmt(data.totals.expenseCents)}
              hint={
                <Change
                  now={data.totals.expenseCents}
                  before={data.previous.expenseCents}
                  inverse
                />
              }
            />
            <Stat
              label="Balance"
              value={fmt(data.totals.netCents)}
              tone={data.totals.netCents < 0 ? 'danger' : undefined}
              hint={<Change now={data.totals.netCents} before={data.previous.netCents} />}
            />
            <Stat
              label="Tasa de ahorro"
              value={
                data.totals.incomeCents > 0
                  ? formatPercent(data.totals.savingsRate)
                  : 'Sin ingresos'
              }
              hint={
                data.previous.incomeCents > 0
                  ? `Antes: ${formatPercent(data.previous.savingsRate)}`
                  : undefined
              }
            />
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Ingresos y gastos por mes">
              <FlowsChart data={data.months} />
            </Panel>
            <Panel title="Evolución del patrimonio">
              <NetWorthChart data={data.netWorth} />
            </Panel>
          </div>

          <Panel title="Flujo de dinero mes a mes" padded={false}>
            <div className="overflow-x-auto">
              <table className="num w-full text-sm">
                <thead className="bg-surface-muted text-muted-foreground border-y text-left">
                  <tr>
                    <th scope="col" className="px-5 py-2 font-medium">
                      Mes
                    </th>
                    <th scope="col" className="px-5 py-2 text-right font-medium">
                      Ingresos
                    </th>
                    <th scope="col" className="px-5 py-2 text-right font-medium">
                      Gastos
                    </th>
                    <th scope="col" className="px-5 py-2 text-right font-medium">
                      Balance
                    </th>
                    <th scope="col" className="px-5 py-2 text-right font-medium">
                      Ahorro
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.months.map((m) => (
                    <tr key={m.month}>
                      <th scope="row" className="px-5 py-2 text-left font-normal">
                        {formatMonth(m.month)}
                      </th>
                      <td className="px-5 py-2 text-right">{fmt(m.incomeCents)}</td>
                      <td className="px-5 py-2 text-right">{fmt(m.expenseCents)}</td>
                      <td
                        className={cn(
                          'px-5 py-2 text-right font-medium',
                          m.netCents < 0 && 'text-danger',
                        )}
                      >
                        {fmt(m.netCents)}
                      </td>
                      <td className="text-muted-foreground px-5 py-2 text-right">
                        {m.incomeCents > 0 ? formatPercent(m.savingsRate) : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t font-semibold">
                  <tr>
                    <th scope="row" className="px-5 py-2.5 text-left">
                      Total
                    </th>
                    <td className="px-5 py-2.5 text-right">{fmt(data.totals.incomeCents)}</td>
                    <td className="px-5 py-2.5 text-right">{fmt(data.totals.expenseCents)}</td>
                    <td className="px-5 py-2.5 text-right">{fmt(data.totals.netCents)}</td>
                    <td className="px-5 py-2.5 text-right">
                      {data.totals.incomeCents > 0 ? formatPercent(data.totals.savingsRate) : ''}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </Panel>

          <Panel title="Gastos por categoría" padded={false}>
            {data.categories.length === 0 ? (
              <p className="text-muted-foreground px-5 pb-5 text-sm">
                No hay gastos en este periodo.
              </p>
            ) : (
              <table className="num w-full text-sm">
                <thead className="bg-surface-muted text-muted-foreground border-y text-left">
                  <tr>
                    <th scope="col" className="px-5 py-2 font-medium">
                      Categoría
                    </th>
                    <th scope="col" className="px-5 py-2 text-right font-medium">
                      Gasto
                    </th>
                    <th scope="col" className="px-5 py-2 text-right font-medium">
                      Del total
                    </th>
                    <th scope="col" className="px-5 py-2 text-right font-medium">
                      Periodo anterior
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.categories.map((c) => (
                    <tr key={String(c.categoryId)}>
                      <th scope="row" className="px-5 py-2 text-left font-normal">
                        <span className="flex items-center gap-2">
                          <ColorDot color={c.color} />
                          {c.name}
                        </span>
                      </th>
                      <td className="px-5 py-2 text-right font-medium">{fmt(c.amountCents)}</td>
                      <td className="px-5 py-2 text-right">{formatPercent(c.share)}</td>
                      <td className="text-muted-foreground px-5 py-2 text-right">
                        {fmt(c.previousCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        </div>
      )}
    </>
  )
}
