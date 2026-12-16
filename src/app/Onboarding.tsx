import { Plus, Trash2 } from 'lucide-react'
import { lazy, Suspense, useState, type ReactNode } from 'react'
import { CURRENCIES, MIN_PASSWORD, type OnboardingInput } from '@shared/contracts/system'
import type { AccountType } from '@shared/contracts/accounts'
import { parseMoney } from '@shared/money'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input, Select } from '@/components/ui/input'
import { Switch } from '@/components/ui/misc'
import { MoneyInput } from '@/components/money'
import { call, errorMessage } from '@/lib/api'
import { ACCOUNT_TYPE_LABEL } from '@/lib/labels'
import { useUi } from '@/lib/store'
import { isWeb } from '@/lib/platform'

// Google Drive only exists in the browser version, and its code only loads there.
// MODE is written out (not isWeb) so the desktop build drops the import entirely.
const cloudUi = () => import('@/web/CloudUi')
const RestoreWithGoogle =
  import.meta.env.MODE === 'web'
    ? lazy(() => cloudUi().then((m) => ({ default: m.RestoreWithGoogle })))
    : () => null
const BackupStep =
  import.meta.env.MODE === 'web'
    ? lazy(() => cloudUi().then((m) => ({ default: m.BackupStep })))
    : () => null

type EssentialKey = OnboardingInput['essentialExpenses'][number]['categoryKey']
const ESSENTIALS: { key: EssentialKey; label: string }[] = [
  { key: 'housing', label: 'Vivienda (alquiler o hipoteca)' },
  { key: 'utilities', label: 'Suministros (luz, agua, gas, internet)' },
  { key: 'food', label: 'Alimentación' },
  { key: 'transport', label: 'Transporte' },
  { key: 'health', label: 'Salud' },
  { key: 'insurance', label: 'Seguros' },
  { key: 'debts', label: 'Préstamos y deudas' },
]

const CURRENCY_LABEL: Record<(typeof CURRENCIES)[number], string> = {
  EUR: 'Euro (€)',
  USD: 'Dólar estadounidense ($)',
  GBP: 'Libra esterlina (£)',
  CHF: 'Franco suizo (CHF)',
  MXN: 'Peso mexicano',
  ARS: 'Peso argentino',
  COP: 'Peso colombiano',
  CLP: 'Peso chileno',
  PEN: 'Sol peruano',
}

interface AccountDraft {
  name: string
  type: AccountType
  balance: string
}

const STEPS = [
  'Nombre',
  'Moneda',
  'Cuentas',
  'Ingresos',
  'Gastos esenciales',
  'Objetivo de ahorro',
  'Fondo de emergencia',
  'Copias de seguridad',
] as const

/** Onboarding: every step can be skipped and set up later. */
export function Onboarding({ onDone }: { onDone(): void }) {
  const toast = useUi((s) => s.toast)
  const setCurrencyUi = useUi((s) => s.setCurrency)
  const [step, setStep] = useState(0)
  const [pending, setPending] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  const [userName, setUserName] = useState('')
  const [currency, setCurrency] = useState<(typeof CURRENCIES)[number]>('EUR')
  const [accounts, setAccounts] = useState<AccountDraft[]>([
    { name: 'Cuenta principal', type: 'checking', balance: '' },
    { name: 'Efectivo', type: 'cash', balance: '' },
  ])
  const [income, setIncome] = useState({ name: 'Nómina', amount: '', day: '1' })
  const [essentials, setEssentials] = useState<Partial<Record<EssentialKey, string>>>({})
  const [goal, setGoal] = useState({ name: '', target: '', date: '' })
  const [emergency, setEmergency] = useState({ months: '6', current: '' })
  const [backup, setBackup] = useState({ enable: !isWeb, password: '', confirm: '' })

  // Skipped steps are tracked here so they are not sent at the end.
  const [skipped, setSkipped] = useState<Set<number>>(new Set())

  const validate = (i: number): Record<string, string> => {
    const e: Record<string, string> = {}
    if (i === 2)
      accounts.forEach((a, idx) => {
        if (!a.name.trim()) e[`acc${idx}`] = 'Ponle un nombre.'
        else if (a.balance.trim() && parseMoney(a.balance) === null)
          e[`acc${idx}`] = 'Escribe un saldo válido, por ejemplo 1.250,00.'
      })
    if (i === 3) {
      const c = parseMoney(income.amount)
      if (!income.name.trim()) e.incomeName = 'Ponle un nombre.'
      if (c === null || c <= 0) e.incomeAmount = 'Escribe un importe mayor que cero.'
      const d = Number(income.day)
      if (!Number.isInteger(d) || d < 1 || d > 31) e.incomeDay = 'Elige un día entre 1 y 31.'
    }
    if (i === 4)
      for (const { key } of ESSENTIALS) {
        const t = essentials[key]
        if (t?.trim()) {
          const c = parseMoney(t)
          if (c === null || c <= 0) e[key] = 'Escribe un importe válido.'
        }
      }
    if (i === 5) {
      if (!goal.name.trim()) e.goalName = 'Ponle un nombre al objetivo.'
      const c = parseMoney(goal.target)
      if (c === null || c <= 0) e.goalTarget = 'Escribe la cantidad que quieres reunir.'
    }
    if (i === 6) {
      const m = Number(emergency.months)
      if (!Number.isInteger(m) || m < 1 || m > 24) e.months = 'Elige entre 1 y 24 meses.'
      if (emergency.current.trim()) {
        const c = parseMoney(emergency.current)
        if (c === null || c < 0) e.current = 'Escribe un importe válido.'
      }
    }
    if (i === 7 && backup.enable) {
      if (backup.password.length < MIN_PASSWORD)
        e.password = `Debe tener al menos ${MIN_PASSWORD} caracteres.`
      else if (backup.password !== backup.confirm) e.confirm = 'Las contraseñas no coinciden.'
    }
    return e
  }

  const buildInput = (skip: Set<number>): OnboardingInput => ({
    userName: skip.has(0) ? '' : userName.trim(),
    currency: skip.has(1) ? 'EUR' : currency,
    accounts: skip.has(2)
      ? []
      : accounts.map((a) => ({
          name: a.name.trim(),
          type: a.type,
          balanceCents: parseMoney(a.balance) ?? 0,
        })),
    income: skip.has(3)
      ? null
      : {
          name: income.name.trim(),
          amountCents: parseMoney(income.amount) ?? 0,
          dayOfMonth: Number(income.day),
        },
    essentialExpenses: skip.has(4)
      ? []
      : ESSENTIALS.flatMap(({ key }) => {
          const c = parseMoney(essentials[key] ?? '')
          return c && c > 0 ? [{ categoryKey: key, amountCents: c }] : []
        }),
    savingsGoal: skip.has(5)
      ? null
      : {
          name: goal.name.trim(),
          targetCents: parseMoney(goal.target) ?? 0,
          targetDate: goal.date || null,
        },
    emergencyFund: skip.has(6)
      ? null
      : {
          targetMonths: Number(emergency.months),
          currentCents: parseMoney(emergency.current) ?? 0,
        },
    backup:
      skip.has(7) || !backup.enable
        ? { enable: false, password: null }
        : { enable: true, password: backup.password },
  })

  const finish = async (skip: Set<number>) => {
    setPending(true)
    try {
      const input = buildInput(skip)
      await call('onboarding.complete', input)
      setCurrencyUi(input.currency)
      if (import.meta.env.MODE === 'web') void import('@/web/cloudSync').then((m) => m.syncNow())
      onDone()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setPending(false)
    }
  }

  const advance = (skip: boolean) => {
    const nextSkipped = new Set(skipped)
    if (skip) nextSkipped.add(step)
    else {
      const e = validate(step)
      setErrors(e)
      if (Object.keys(e).length > 0) return
      nextSkipped.delete(step)
    }
    setErrors({})
    setSkipped(nextSkipped)
    if (step === STEPS.length - 1) void finish(nextSkipped)
    else setStep(step + 1)
  }

  const content: Record<number, { title: string; text: string; body: ReactNode }> = {
    0: {
      title: 'Te damos la bienvenida a Arca',
      text: 'Vamos a preparar tus finanzas en unos minutos. Puedes omitir cualquier paso y completarlo más tarde.',
      body: (
        <>
          <Field
            label="¿Cómo te llamas?"
            hint="Solo se usa para saludarte. Se guarda en tu equipo."
          >
            <Input
              autoFocus
              value={userName}
              onChange={(e) => setUserName(e.target.value)}
              maxLength={60}
            />
          </Field>
          {isWeb && (
            <Suspense fallback={null}>
              <RestoreWithGoogle onRestored={onDone} />
            </Suspense>
          )}
        </>
      ),
    },
    1: {
      title: 'Moneda',
      text: 'Todas las cantidades se mostrarán en esta moneda.',
      body: (
        <Field label="Moneda principal">
          <Select
            value={currency}
            onChange={(e) => setCurrency(e.target.value as (typeof CURRENCIES)[number])}
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {CURRENCY_LABEL[c]}
              </option>
            ))}
          </Select>
        </Field>
      ),
    },
    2: {
      title: 'Tus cuentas',
      text: 'Añade dónde tienes tu dinero hoy y cuánto hay en cada sitio. No se piden datos bancarios ni contraseñas del banco.',
      body: (
        <div className="flex flex-col gap-4">
          {accounts.map((a, i) => (
            <div key={i} className="grid grid-cols-[1fr_11rem_10rem_auto] items-start gap-2">
              <Field label="Nombre" error={errors[`acc${i}`]}>
                <Input
                  value={a.name}
                  onChange={(e) =>
                    setAccounts(
                      accounts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                    )
                  }
                />
              </Field>
              <Field label="Tipo">
                <Select
                  value={a.type}
                  onChange={(e) =>
                    setAccounts(
                      accounts.map((x, j) =>
                        j === i ? { ...x, type: e.target.value as AccountType } : x,
                      ),
                    )
                  }
                >
                  {Object.entries(ACCOUNT_TYPE_LABEL).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Saldo actual">
                <MoneyInput
                  value={a.balance}
                  onValueChange={(t) =>
                    setAccounts(accounts.map((x, j) => (j === i ? { ...x, balance: t } : x)))
                  }
                />
              </Field>
              <Button
                variant="ghost"
                size="icon"
                className="mt-7"
                aria-label={`Quitar ${a.name || 'cuenta'}`}
                onClick={() => setAccounts(accounts.filter((_, j) => j !== i))}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          <div>
            <Button
              variant="secondary"
              onClick={() => setAccounts([...accounts, { name: '', type: 'savings', balance: '' }])}
              disabled={accounts.length >= 20}
            >
              <Plus /> Añadir otra cuenta
            </Button>
          </div>
        </div>
      ),
    },
    3: {
      title: 'Tus ingresos habituales',
      text: 'Lo usaremos para avisarte cuando toque cobrar. Cuando llegue, lo confirmas con un clic.',
      body: (
        <div className="grid grid-cols-[1fr_12rem_8rem] gap-3">
          <Field label="Concepto" error={errors.incomeName}>
            <Input
              value={income.name}
              onChange={(e) => setIncome({ ...income, name: e.target.value })}
            />
          </Field>
          <Field label="Importe al mes" error={errors.incomeAmount}>
            <MoneyInput
              value={income.amount}
              onValueChange={(t) => setIncome({ ...income, amount: t })}
            />
          </Field>
          <Field label="Día de cobro" error={errors.incomeDay}>
            <Input
              type="number"
              min={1}
              max={31}
              value={income.day}
              onChange={(e) => setIncome({ ...income, day: e.target.value })}
            />
          </Field>
        </div>
      ),
    },
    4: {
      title: 'Gastos esenciales al mes',
      text: 'Lo imprescindible para vivir. Se convierte en tu presupuesto mensual y sirve para calcular tu fondo de emergencia. Deja vacío lo que no tengas.',
      body: (
        <div className="flex flex-col gap-3">
          {ESSENTIALS.map(({ key, label }) => (
            <div key={key} className="grid grid-cols-[1fr_12rem] items-center gap-3">
              <span>{label}</span>
              <div>
                <MoneyInput
                  aria-label={label}
                  aria-invalid={errors[key] ? true : undefined}
                  value={essentials[key] ?? ''}
                  onValueChange={(t) => setEssentials({ ...essentials, [key]: t })}
                />
                {errors[key] && <p className="text-danger mt-1 text-xs">{errors[key]}</p>}
              </div>
            </div>
          ))}
        </div>
      ),
    },
    5: {
      title: 'Un objetivo de ahorro',
      text: 'Por ejemplo, unas vacaciones o un coche. Iremos calculando cuándo lo alcanzarás.',
      body: (
        <div className="grid grid-cols-2 gap-3">
          <Field label="¿Para qué ahorras?" error={errors.goalName} className="col-span-2">
            <Input
              value={goal.name}
              placeholder="Vacaciones de verano"
              onChange={(e) => setGoal({ ...goal, name: e.target.value })}
            />
          </Field>
          <Field label="Cantidad objetivo" error={errors.goalTarget}>
            <MoneyInput
              value={goal.target}
              onValueChange={(t) => setGoal({ ...goal, target: t })}
            />
          </Field>
          <Field label="Fecha límite (opcional)">
            <Input
              type="date"
              value={goal.date}
              onChange={(e) => setGoal({ ...goal, date: e.target.value })}
            />
          </Field>
        </div>
      ),
    },
    6: {
      title: 'Fondo de emergencia',
      text: 'Dinero apartado para imprevistos. Lo habitual son entre 3 y 6 meses de gastos esenciales. Sigue en tus cuentas, pero deja de contar como disponible.',
      body: (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Meses que quieres cubrir" error={errors.months}>
            <Input
              type="number"
              min={1}
              max={24}
              value={emergency.months}
              onChange={(e) => setEmergency({ ...emergency, months: e.target.value })}
            />
          </Field>
          <Field
            label="¿Cuánto tienes ya apartado?"
            hint="Debe estar dentro del saldo de tus cuentas."
            error={errors.current}
          >
            <MoneyInput
              value={emergency.current}
              onValueChange={(t) => setEmergency({ ...emergency, current: t })}
            />
          </Field>
        </div>
      ),
    },
    7: isWeb
      ? {
          title: 'Copias de seguridad',
          text: 'Tus datos se guardan solo en este navegador.',
          body: (
            <Suspense fallback={null}>
              <BackupStep />
            </Suspense>
          ),
        }
      : {
          title: 'Copias de seguridad',
          text: 'Arca guarda una copia cifrada cada semana en Documentos › Arca › Copias de seguridad. Puedes cambiar la carpeta luego (por ejemplo, a un disco externo).',
          body: (
            <div className="flex flex-col gap-4">
              <label className="flex items-center justify-between gap-4">
                <span>Hacer copias automáticas</span>
                <Switch
                  checked={backup.enable}
                  onCheckedChange={(v) => setBackup({ ...backup, enable: v })}
                  label="Hacer copias automáticas"
                />
              </label>
              {backup.enable && (
                <>
                  <Field
                    label="Contraseña de las copias"
                    hint="Necesitarás esta contraseña para restaurar una copia. Apúntala en un lugar seguro: no se puede recuperar."
                    error={errors.password}
                  >
                    <Input
                      type="password"
                      autoComplete="new-password"
                      value={backup.password}
                      onChange={(e) => setBackup({ ...backup, password: e.target.value })}
                    />
                  </Field>
                  <Field label="Repite la contraseña" error={errors.confirm}>
                    <Input
                      type="password"
                      autoComplete="new-password"
                      value={backup.confirm}
                      onChange={(e) => setBackup({ ...backup, confirm: e.target.value })}
                    />
                  </Field>
                </>
              )}
            </div>
          ),
        },
  }

  const current = content[step]!
  const last = step === STEPS.length - 1

  return (
    <main className="flex min-h-full justify-center overflow-y-auto px-6 py-12">
      <div className="w-full max-w-2xl">
        <ol className="mb-10 flex gap-1.5" aria-label="Progreso del asistente">
          {STEPS.map((s, i) => (
            <li
              key={s}
              aria-current={i === step ? 'step' : undefined}
              className={`h-1.5 flex-1 rounded-full ${i <= step ? 'bg-primary' : 'bg-border'}`}
            >
              <span className="sr-only">{`Paso ${i + 1}: ${s}`}</span>
            </li>
          ))}
        </ol>
        <p className="text-muted-foreground text-sm">
          Paso {step + 1} de {STEPS.length}
        </p>
        <h1 className="mt-1 text-xl font-semibold">{current.title}</h1>
        <p className="text-muted-foreground mt-2 mb-8 max-w-xl">{current.text}</p>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            advance(false)
          }}
        >
          {current.body}
          <div className="mt-10 flex items-center justify-between gap-3">
            <Button
              variant="ghost"
              onClick={() => setStep(step - 1)}
              disabled={step === 0 || pending}
            >
              Atrás
            </Button>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => advance(true)} loading={pending}>
                Omitir
              </Button>
              <Button type="submit" loading={pending}>
                {last ? (pending ? 'Preparando…' : 'Empezar a usar Arca') : 'Continuar'}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </main>
  )
}
