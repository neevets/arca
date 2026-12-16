import { useState, type FormEvent } from 'react'
import type { EmergencyFundDTO, EssentialSource } from '@shared/contracts/pots'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input, Select } from '@/components/ui/input'
import { Progress, Switch } from '@/components/ui/misc'
import { ErrorNote, Loading, PageHeader, Panel, Stat } from '@/components/layout'
import { MoneyInput, useMoneyField } from '@/components/money'
import { call } from '@/lib/api'
import { useAccounts } from '@/lib/data'
import { useMoney } from '@/lib/format'
import { useMutation, useQuery } from '@/lib/hooks'
import { PotHistory, PotMovementDialog } from './PotMovements'

const SOURCE_TEXT: Record<EssentialSource, string> = {
  manual: 'Cantidad indicada por ti.',
  history: 'Media de tus gastos en categorías esenciales de los últimos meses.',
  budgets: 'Suma de tus presupuestos en categorías esenciales.',
  none: 'Todavía no hay datos: anota gastos esenciales o indica la cantidad a mano.',
}

export function EmergencyPage() {
  const { data, error, loading } = useQuery('emergency', () => call('pots.emergency'))
  const fmt = useMoney()
  const [moving, setMoving] = useState<'in' | 'out' | null>(null)
  const [configuring, setConfiguring] = useState(false)

  if (error) return <ErrorNote message={error.message} />
  if (!data) return loading ? <Loading /> : null

  const months = data.monthsCovered.toLocaleString('es-ES')
  return (
    <>
      <PageHeader
        title="Fondo de emergencia"
        description="Dinero reservado para imprevistos: una avería, una baja, quedarte sin trabajo. Sigue en tus cuentas, pero no cuenta como disponible para gastar."
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfiguring(true)}>
              Configurar
            </Button>
            <Button
              variant="secondary"
              onClick={() => setMoving('out')}
              disabled={data.balanceCents <= 0 || data.potId === null}
            >
              Retirar
            </Button>
            <Button onClick={() => setMoving('in')} disabled={data.potId === null}>
              Apartar dinero
            </Button>
          </>
        }
      />

      <section
        className="bg-surface mb-6 rounded-xl border px-7 py-6"
        aria-label="Estado del fondo"
      >
        <p className="text-muted-foreground">Tienes apartado</p>
        <p className="num text-hero mt-1 leading-tight font-semibold tracking-tight">
          {fmt(data.balanceCents)}
        </p>
        {data.targetCents > 0 ? (
          <>
            <p className="text-muted-foreground mt-2">
              {data.progress >= 1
                ? '¡Objetivo cumplido! '
                : `Te faltan ${fmt(data.remainingCents)} para tu objetivo de ${fmt(data.targetCents)}. `}
              Cubre {months} {data.monthsCovered === 1 ? 'mes' : 'meses'} de gastos esenciales.
            </p>
            <div className="mt-4">
              <Progress value={data.progress} label="Progreso del fondo de emergencia" />
            </div>
          </>
        ) : (
          <p className="text-muted-foreground mt-2">
            Para fijar un objetivo necesitamos saber tus gastos esenciales al mes. Pulsa Configurar
            para indicarlos.
          </p>
        )}
        <div className="mt-6 grid grid-cols-2 gap-6 border-t pt-5 md:grid-cols-3">
          <Stat
            label="Objetivo"
            value={`${data.targetMonths} meses`}
            hint={data.targetCents > 0 ? fmt(data.targetCents) : undefined}
          />
          <Stat
            label="Gastos esenciales al mes"
            value={fmt(data.essentialMonthlyCents)}
            hint={SOURCE_TEXT[data.essentialSource]}
          />
          <Stat label="Meses cubiertos" value={months} />
        </div>
      </section>

      <Panel title="Aportaciones y retiradas">
        {data.potId !== null && (
          <PotHistory
            potId={data.potId}
            emptyText="Aún no has apartado dinero. Empieza con lo que puedas: cualquier cantidad cuenta."
          />
        )}
      </Panel>

      {moving && data.potId !== null && (
        <PotMovementDialog
          potId={data.potId}
          title="Fondo de emergencia"
          initial={moving}
          balanceCents={data.balanceCents}
          onClose={() => setMoving(null)}
        />
      )}
      {configuring && <ConfigureDialog fund={data} onClose={() => setConfiguring(false)} />}
    </>
  )
}

function ConfigureDialog({ fund, onClose }: { fund: EmergencyFundDTO; onClose(): void }) {
  const accounts = useAccounts()
  const { run, pending } = useMutation()
  const [months, setMonths] = useState(String(fund.targetMonths))
  const [manual, setManual] = useState(fund.essentialSource === 'manual')
  const essential = useMoneyField(
    fund.essentialSource === 'manual' ? fund.essentialMonthlyCents : null,
    { allowZero: true },
  )
  const [accountId, setAccountId] = useState(fund.accountId ? String(fund.accountId) : '')
  const [touched, setTouched] = useState(false)

  const m = Number(months)
  const monthsError =
    Number.isInteger(m) && m >= 1 && m <= 24 ? undefined : 'Elige entre 1 y 24 meses.'
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (monthsError || (manual && essential.error)) return
    const ok = await run(
      () =>
        call('pots.configureEmergency', {
          targetMonths: m,
          essentialMonthlyOverrideCents: manual ? essential.cents : null,
          accountId: accountId ? Number(accountId) : null,
        }),
      'Fondo configurado',
    )
    if (ok) onClose()
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Configurar el fondo de emergencia">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field
          label="¿Cuántos meses quieres cubrir?"
          hint="Se recomienda entre 3 y 6 meses."
          error={touched ? monthsError : undefined}
        >
          <Input
            type="number"
            min={1}
            max={24}
            value={months}
            onChange={(e) => setMonths(e.target.value)}
          />
        </Field>
        <label className="flex items-start justify-between gap-4">
          <span>
            <span className="block">Indicar los gastos esenciales a mano</span>
            <span className="text-muted-foreground text-sm">
              Si no, se calculan con tu historial o tus presupuestos esenciales.
            </span>
          </span>
          <Switch
            checked={manual}
            onCheckedChange={setManual}
            label="Indicar los gastos esenciales a mano"
          />
        </label>
        {manual && (
          <Field label="Gastos esenciales al mes" error={touched ? essential.error : undefined}>
            <MoneyInput value={essential.text} onValueChange={essential.setText} />
          </Field>
        )}
        <Field label="¿En qué cuenta lo guardas? (opcional)" hint="Solo como referencia para ti.">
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
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={pending}>
            Guardar
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
