import { Plus, Trash2 } from 'lucide-react'
import { lazy, Suspense, useState, type ReactNode } from 'react'
import { MIN_PASSWORD, type OnboardingInput } from '@shared/contracts/system'
import type { AccountType } from '@shared/contracts/accounts'
import { parseMoney } from '@shared/money'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/misc'
import { MoneyInput } from '@/components/money'
import { call, errorMessage } from '@/lib/api'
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
  { key: 'housing', label: 'Alquiler o hipoteca' },
  { key: 'utilities', label: 'Luz, agua e internet' },
  { key: 'food', label: 'Alimentación' },
  { key: 'transport', label: 'Transporte' },
  { key: 'insurance', label: 'Seguros' },
]

interface AccountDraft {
  name: string
  type: AccountType
  balance: string
}

const STEPS = ['name', 'accounts', 'income', 'essentials', 'backup'] as const
type Step = (typeof STEPS)[number]

/** Onboarding: every step can be skipped and set up later. */
export function Onboarding({ onDone }: { onDone(): void }) {
  const toast = useUi((s) => s.toast)
  const setCurrencyUi = useUi((s) => s.setCurrency)
  const [index, setIndex] = useState(0)
  const [pending, setPending] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  const [userName, setUserName] = useState('')
  const [accounts, setAccounts] = useState<AccountDraft[]>([
    { name: 'Banco', type: 'checking', balance: '' },
    { name: 'Efectivo', type: 'cash', balance: '' },
  ])
  const [income, setIncome] = useState({ name: 'Nómina', amount: '', day: '1' })
  const [essentials, setEssentials] = useState<Partial<Record<EssentialKey, string>>>({})
  const [backup, setBackup] = useState({ enable: !isWeb, password: '', confirm: '' })

  // Skipped steps are tracked here so they are not sent at the end.
  const [skipped, setSkipped] = useState<Set<Step>>(new Set())
  const step = STEPS[index]!

  const validate = (s: Step): Record<string, string> => {
    const e: Record<string, string> = {}
    if (s === 'accounts')
      accounts.forEach((a, idx) => {
        if (!a.name.trim()) e[`acc${idx}`] = 'Ponle un nombre.'
        else if (a.balance.trim() && parseMoney(a.balance) === null)
          e[`acc${idx}`] = 'Escribe un saldo válido, por ejemplo 1.250,00.'
      })
    if (s === 'income') {
      const c = parseMoney(income.amount)
      if (!income.name.trim()) e.incomeName = 'Ponle un nombre.'
      if (c === null || c <= 0) e.incomeAmount = 'Escribe un importe mayor que cero.'
      const d = Number(income.day)
      if (!Number.isInteger(d) || d < 1 || d > 31) e.incomeDay = 'Elige un día entre 1 y 31.'
    }
    if (s === 'essentials')
      for (const { key } of ESSENTIALS) {
        const t = essentials[key]
        if (t?.trim()) {
          const c = parseMoney(t)
          if (c === null || c <= 0) e[key] = 'Escribe un importe válido.'
        }
      }
    if (s === 'backup' && backup.enable) {
      if (backup.password.length < MIN_PASSWORD)
        e.password = `Debe tener al menos ${MIN_PASSWORD} caracteres.`
      else if (backup.password !== backup.confirm) e.confirm = 'Las contraseñas no coinciden.'
    }
    return e
  }

  const buildInput = (skip: Set<Step>): OnboardingInput => ({
    userName: skip.has('name') ? '' : userName.trim(),
    currency: 'EUR',
    accounts: skip.has('accounts')
      ? []
      : accounts.map((a) => ({
          name: a.name.trim(),
          type: a.type,
          balanceCents: parseMoney(a.balance) ?? 0,
        })),
    income: skip.has('income')
      ? null
      : {
          name: income.name.trim(),
          amountCents: parseMoney(income.amount) ?? 0,
          dayOfMonth: Number(income.day),
        },
    essentialExpenses: skip.has('essentials')
      ? []
      : ESSENTIALS.flatMap(({ key }) => {
          const c = parseMoney(essentials[key] ?? '')
          return c && c > 0 ? [{ categoryKey: key, amountCents: c }] : []
        }),
    savingsGoal: null,
    emergencyFund: null,
    backup:
      skip.has('backup') || !backup.enable
        ? { enable: false, password: null }
        : { enable: true, password: backup.password },
  })

  const finish = async (skip: Set<Step>) => {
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
    if (index === STEPS.length - 1) void finish(nextSkipped)
    else setIndex(index + 1)
  }

  const setAccount = (i: number, patch: Partial<AccountDraft>) =>
    setAccounts(accounts.map((x, j) => (j === i ? { ...x, ...patch } : x)))

  const content: Record<Step, { title: string; text?: string; body: ReactNode }> = {
    name: {
      title: 'Te damos la bienvenida a Arca',
      body: (
        <>
          <Field label="¿Cómo te llamas?">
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
    accounts: {
      title: '¿Cuánto dinero tienes?',
      body: (
        <div className="flex flex-col gap-3">
          {accounts.map((a, i) => (
            <div key={i}>
              <div className="grid grid-cols-[1fr_9rem_auto] items-center gap-2">
                <Input
                  aria-label="Nombre de la cuenta"
                  aria-invalid={errors[`acc${i}`] ? true : undefined}
                  placeholder="Nombre"
                  value={a.name}
                  onChange={(e) => setAccount(i, { name: e.target.value })}
                />
                <MoneyInput
                  aria-label="Saldo actual"
                  value={a.balance}
                  onValueChange={(t) => setAccount(i, { balance: t })}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Quitar ${a.name || 'cuenta'}`}
                  onClick={() => setAccounts(accounts.filter((_, j) => j !== i))}
                >
                  <Trash2 />
                </Button>
              </div>
              {errors[`acc${i}`] && <p className="text-danger mt-1 text-xs">{errors[`acc${i}`]}</p>}
            </div>
          ))}
          <div>
            <Button
              variant="ghost"
              onClick={() =>
                setAccounts([...accounts, { name: '', type: 'checking', balance: '' }])
              }
              disabled={accounts.length >= 20}
            >
              <Plus /> Añadir cuenta
            </Button>
          </div>
        </div>
      ),
    },
    income: {
      title: '¿Cuánto cobras al mes?',
      body: (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_10rem_7rem]">
          <Field label="Concepto" error={errors.incomeName} className="col-span-2 sm:col-span-1">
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
              inputMode="numeric"
              min={1}
              max={31}
              value={income.day}
              onChange={(e) => setIncome({ ...income, day: e.target.value })}
            />
          </Field>
        </div>
      ),
    },
    essentials: {
      title: 'Gastos fijos al mes',
      body: (
        <div className="flex flex-col gap-3">
          {ESSENTIALS.map(({ key, label }) => (
            <div key={key} className="grid grid-cols-[1fr_9rem] items-center gap-3">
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
    backup: isWeb
      ? {
          title: 'Copia de seguridad',
          body: (
            <Suspense fallback={null}>
              <BackupStep />
            </Suspense>
          ),
        }
      : {
          title: 'Copia de seguridad',
          text: 'Una copia cifrada cada semana en Documentos › Arca.',
          body: (
            <div className="flex flex-col gap-4">
              <label className="flex items-center justify-between gap-4">
                <span>Copias automáticas</span>
                <Switch
                  checked={backup.enable}
                  onCheckedChange={(v) => setBackup({ ...backup, enable: v })}
                  label="Copias automáticas"
                />
              </label>
              {backup.enable && (
                <>
                  <Field
                    label="Contraseña de las copias"
                    hint="Si la olvidas, no se puede recuperar."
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

  const current = content[step]
  const last = index === STEPS.length - 1

  return (
    <main className="flex min-h-full justify-center overflow-y-auto px-5 py-10 sm:px-6 sm:py-12">
      <div className="w-full max-w-lg">
        <ol className="mb-10 flex gap-1.5" aria-label="Progreso">
          {STEPS.map((s, i) => (
            <li
              key={s}
              aria-current={i === index ? 'step' : undefined}
              className={`h-1 flex-1 rounded-full ${i <= index ? 'bg-primary' : 'bg-border'}`}
            >
              <span className="sr-only">{`Paso ${i + 1} de ${STEPS.length}`}</span>
            </li>
          ))}
        </ol>
        <h1 className="text-xl font-semibold">{current.title}</h1>
        {current.text && <p className="text-muted-foreground mt-1">{current.text}</p>}
        <form
          className="mt-6"
          onSubmit={(e) => {
            e.preventDefault()
            advance(false)
          }}
        >
          {current.body}
          <div className="mt-10 flex items-center justify-between gap-3">
            <Button
              variant="ghost"
              onClick={() => setIndex(index - 1)}
              disabled={index === 0 || pending}
              className={index === 0 ? 'invisible' : undefined}
            >
              Atrás
            </Button>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => advance(true)} loading={pending}>
                Omitir
              </Button>
              <Button type="submit" loading={pending}>
                {last ? 'Empezar' : 'Continuar'}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </main>
  )
}
