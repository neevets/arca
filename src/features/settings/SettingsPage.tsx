import { useState, type FormEvent, type ReactNode } from 'react'
import { CURRENCIES } from '@shared/contracts/system'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input, Select } from '@/components/ui/input'
import { Segmented } from '@/components/ui/misc'
import { ErrorNote, Loading, PageHeader } from '@/components/layout'
import { call } from '@/lib/api'
import { useMutation, useQuery } from '@/lib/hooks'
import { useUi, type Theme } from '@/lib/store'
import { AccentPicker } from './AccentPicker'
import { BackupSection } from './BackupSection'
import { CategoriesSection } from './CategoriesSection'
import { SecuritySection } from './SecuritySection'
import { UpdatesSection } from './UpdatesSection'

export function Section({
  title,
  description,
  children,
}: {
  title: string
  description?: ReactNode
  children: ReactNode
}) {
  return (
    <section
      className="grid gap-6 border-t py-8 first-of-type:border-t-0 first-of-type:pt-0 md:grid-cols-[16rem_1fr]"
      aria-label={title}
    >
      <div>
        <h2 className="font-semibold">{title}</h2>
        {description && <p className="text-muted-foreground mt-1 text-sm">{description}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  )
}

export function SettingsPage() {
  const settings = useQuery('settings', () => call('settings.get'))
  const info = useQuery('app-info', () => call('app.info'))
  const theme = useUi((s) => s.theme)
  const setTheme = useUi((s) => s.setTheme)

  if (settings.error) return <ErrorNote message={settings.error.message} />
  if (!settings.data) return <Loading />

  return (
    <>
      <PageHeader title="Ajustes" />
      <Section title="Perfil">
        <ProfileForm
          key={`${settings.data.userName}-${settings.data.currency}`}
          userName={settings.data.userName}
          currency={settings.data.currency}
        />
      </Section>
      <Section title="Apariencia">
        <Segmented<Theme>
          label="Tema"
          value={theme}
          onChange={setTheme}
          options={[
            { value: 'light', label: 'Claro' },
            { value: 'dark', label: 'Oscuro' },
            { value: 'system', label: 'Como el sistema' },
          ]}
        />
        <div className="mt-6">
          <AccentPicker />
        </div>
      </Section>
      <Section
        title="Categorías"
        description="Organiza tus gastos e ingresos. Las subcategorías heredan si son esenciales de su categoría."
      >
        <CategoriesSection />
      </Section>
      <Section
        title="Seguridad y privacidad"
        description="Arca funciona sin conexión. No envía tus datos a ningún sitio ni guarda credenciales bancarias."
      >
        <SecuritySection />
      </Section>
      <Section
        title="Copias de seguridad"
        description="Copias cifradas de todos tus datos para no perder nada si se estropea el equipo."
      >
        <BackupSection />
      </Section>
      <Section
        title="Actualizaciones"
        description="Arca solo consulta en GitHub si hay una versión nueva. No envía ningún dato tuyo."
      >
        <UpdatesSection version={info.data?.version} />
      </Section>
      <Section title="Acerca de Arca">
        <dl className="grid grid-cols-[10rem_1fr] gap-y-2 text-sm">
          <dt className="text-muted-foreground">Versión</dt>
          <dd>{info.data?.version}</dd>
          <dt className="text-muted-foreground">Carpeta de datos</dt>
          <dd className="break-all">{info.data?.dataPath}</dd>
        </dl>
      </Section>
    </>
  )
}

function ProfileForm({ userName, currency }: { userName: string; currency: string }) {
  const { run, pending } = useMutation()
  const refreshSession = useUi((s) => s.refreshSession)
  const setCurrency = useUi((s) => s.setCurrency)
  const [name, setName] = useState(userName)
  const [cur, setCur] = useState(currency)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const res = await run(
      () =>
        call('settings.update', {
          userName: name.trim(),
          currency: cur as (typeof CURRENCIES)[number],
        }),
      'Perfil guardado',
    )
    if (res) {
      setCurrency(res.currency)
      refreshSession()
    }
  }

  return (
    <form onSubmit={submit} className="grid max-w-xl gap-4 sm:grid-cols-2">
      <Field label="Tu nombre">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
      </Field>
      <Field label="Moneda">
        <Select value={cur} onChange={(e) => setCur(e.target.value)}>
          {CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </Field>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={pending || (name.trim() === userName && cur === currency)}>
          Guardar perfil
        </Button>
      </div>
    </form>
  )
}
