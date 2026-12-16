import type { ReactNode } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts'
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent'
import { formatShortMonth, formatMonth } from '@shared/format'
import { useIsDark } from '@/lib/data'
import { useMoney } from '@/lib/format'
import { useUi } from '@/lib/store'

/** Paleta validada (CVD y contraste) para claro y oscuro. */
export function useChartColors() {
  const dark = useIsDark()
  return dark
    ? {
        income: '#2fa77b',
        expense: '#7f8cec',
        line: '#62c3a2',
        grid: '#232d29',
        axis: '#95a29b',
        cursor: '#1c2622',
      }
    : {
        income: '#1d8a62',
        expense: '#5b6bd6',
        line: '#1d6b57',
        grid: '#e6eae8',
        axis: '#5a6660',
        cursor: '#eef2f0',
      }
}

function useCompactMoney() {
  const currency = useUi((s) => s.currency)
  const fmt = new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency,
    notation: 'compact',
    maximumFractionDigits: 1,
  })
  return (cents: number) => fmt.format(cents / 100)
}

function TooltipBox({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="bg-surface rounded-lg border px-3 py-2 text-sm shadow-lg">
      <p className="mb-1 font-medium">{title}</p>
      {children}
    </div>
  )
}

function TooltipRow({ color, label, value }: { color?: string; label: string; value: string }) {
  return (
    <p className="flex items-center gap-2">
      {color && (
        <span
          aria-hidden
          className="inline-block size-2.5 rounded-sm"
          style={{ backgroundColor: color }}
        />
      )}
      <span className="text-muted-foreground">{label}</span>
      <span className="num ml-auto pl-4 font-medium">{value}</span>
    </p>
  )
}

const axisProps = (color: string) => ({
  tick: { fill: color, fontSize: 13 },
  tickLine: false,
  axisLine: false,
})

/** Evolución del patrimonio: una sola serie, sin leyenda. */
export function NetWorthChart({
  data: raw,
  height = 240,
}: {
  data: { month: string; netWorthCents: number }[]
  height?: number
}) {
  const c = useChartColors()
  // Se omiten los meses anteriores a tener datos para no dibujar una subida desde cero.
  const first = raw.findIndex((d) => d.netWorthCents !== 0)
  const data = first <= 0 ? raw : raw.slice(first)
  // Con un solo mes no hay línea que trazar: se marca el punto.
  const single = data.length === 1
  const money = useMoney()
  const compact = useCompactMoney()
  return (
    <div role="img" aria-label="Evolución del patrimonio neto por mes" style={{ height }}>
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={c.grid} />
          <XAxis
            dataKey="month"
            tickFormatter={formatShortMonth}
            {...axisProps(c.axis)}
            minTickGap={16}
          />
          <YAxis tickFormatter={compact} width={72} {...axisProps(c.axis)} />
          <Tooltip
            cursor={{ stroke: c.axis, strokeDasharray: '3 3' }}
            content={(p: TooltipContentProps<ValueType, NameType>) =>
              p.active && p.payload?.[0] ? (
                <TooltipBox title={formatMonth(String(p.label))}>
                  <TooltipRow label="Patrimonio" value={money(Number(p.payload[0].value))} />
                </TooltipBox>
              ) : null
            }
          />
          <Line
            type="linear"
            dataKey="netWorthCents"
            stroke={c.line}
            strokeWidth={2}
            dot={single ? { r: 5, fill: c.line, strokeWidth: 2, stroke: 'var(--surface)' } : false}
            activeDot={{ r: 5, strokeWidth: 2, stroke: 'var(--surface)' }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Ingresos frente a gastos por mes: dos series, leyenda y tooltip. */
export function FlowsChart({
  data,
  height = 240,
}: {
  data: { month: string; incomeCents: number; expenseCents: number }[]
  height?: number
}) {
  const c = useChartColors()
  const money = useMoney()
  const compact = useCompactMoney()
  return (
    <div role="img" aria-label="Ingresos y gastos por mes">
      <ul className="mb-2 flex gap-4 text-sm" aria-hidden>
        <li className="flex items-center gap-1.5">
          <span
            className="inline-block size-2.5 rounded-sm"
            style={{ backgroundColor: c.income }}
          />
          Ingresos
        </li>
        <li className="flex items-center gap-1.5">
          <span
            className="inline-block size-2.5 rounded-sm"
            style={{ backgroundColor: c.expense }}
          />
          Gastos
        </li>
      </ul>
      <div style={{ height: height - 28 }}>
        <ResponsiveContainer>
          <BarChart
            data={data}
            margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
            barGap={2}
            barCategoryGap="28%"
          >
            <CartesianGrid vertical={false} stroke={c.grid} />
            <XAxis
              dataKey="month"
              tickFormatter={formatShortMonth}
              interval={data.length > 12 ? 'preserveStartEnd' : 0}
              {...axisProps(c.axis)}
            />
            <YAxis tickFormatter={compact} width={72} {...axisProps(c.axis)} />
            <Tooltip
              cursor={{ fill: c.cursor }}
              content={(p: TooltipContentProps<ValueType, NameType>) =>
                p.active && p.payload?.length ? (
                  <TooltipBox title={formatMonth(String(p.label))}>
                    {p.payload.map((item) => (
                      <TooltipRow
                        key={String(item.dataKey)}
                        color={String(item.color)}
                        label={String(item.name)}
                        value={money(Number(item.value))}
                      />
                    ))}
                  </TooltipBox>
                ) : null
              }
            />
            <Bar
              dataKey="incomeCents"
              name="Ingresos"
              fill={c.income}
              radius={[4, 4, 0, 0]}
              maxBarSize={28}
              isAnimationActive={false}
            />
            <Bar
              dataKey="expenseCents"
              name="Gastos"
              fill={c.expense}
              radius={[4, 4, 0, 0]}
              maxBarSize={28}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
