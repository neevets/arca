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
import { deriveAccent } from '@shared/accent'
import { useUi } from '@/lib/store'

/** Income in the user's color, expenses in grey, balance in ink. */
export function useChartColors() {
  const dark = useIsDark()
  const income = deriveAccent(
    useUi((s) => s.accent),
    dark,
  ).mark
  return dark
    ? {
        income,
        expense: '#8b8b95',
        line: '#f4f4f5',
        grid: '#27272a',
        axis: '#a1a1aa',
        cursor: '#1d1d21',
      }
    : {
        income,
        expense: '#8b8b95',
        line: '#18181b',
        grid: '#ececee',
        axis: '#71717a',
        cursor: '#f4f4f5',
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

/** Net worth over time: a single series, no legend. */
export function NetWorthChart({
  data: raw,
  height = 240,
}: {
  data: { month: string; netWorthCents: number }[]
  height?: number
}) {
  const c = useChartColors()
  // Months before there was any data are left out so no rise from zero is drawn.
  const first = raw.findIndex((d) => d.netWorthCents !== 0)
  const data = first <= 0 ? raw : raw.slice(first)
  // With a single month there is no line to draw: the point is marked.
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

/** Income versus expenses by month: two series, legend and tooltip. */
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
              // Skips labels that would overlap, as on a phone with twelve months.
              interval="preserveStartEnd"
              minTickGap={6}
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
