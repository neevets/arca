import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { eur, expect, launch, nav, test } from './fixtures'

test('onboarding sets up accounts, income and the essentials budget', async ({ ctx: { win } }) => {
  const next = () => win.getByRole('button', { name: /^(Continuar|Empezar)$/ }).click()
  await win.getByLabel('¿Cómo te llamas?').fill('Carmen')
  await next()
  const balances = win.getByLabel('Saldo actual')
  await balances.nth(0).fill('2.450,30')
  await balances.nth(1).fill('120')
  await next()
  await win.getByLabel('Importe al mes').fill('1850')
  await next()
  await win.getByLabel('Alimentación').fill('300')
  await next()
  // Validation: the backup password is required when backups are enabled.
  await next()
  await expect(win.getByText('Debe tener al menos 8 caracteres.')).toBeVisible()
  await win.getByLabel('Contraseña de las copias', { exact: true }).fill('frase segura larga')
  await win.getByLabel('Repite la contraseña').fill('frase segura larga')
  await next()

  await expect(win.getByRole('heading', { name: /, Carmen$/ })).toBeVisible()
  const hero = win.getByRole('region', { name: 'Disponible para gastar' })
  await expect(hero).toContainText(eur('2.570,30 €'))

  await nav(win, 'Presupuestos')
  await expect(win.getByRole('region', { name: 'Esenciales' })).toContainText('Alimentación')
  await nav(win, 'Facturas y recibos')
  await expect(win.getByText('Nómina', { exact: true })).toBeVisible()
})

test('every step can be skipped and the database is encrypted', async ({
  ctx: { win, close },
  dataDir,
}) => {
  for (let i = 0; i < 5; i++) await win.getByRole('button', { name: 'Omitir' }).click()
  await expect(win.getByText('Anota tu primer movimiento')).toBeVisible()
  await close()

  // The file is not readable SQLite: it is encrypted.
  const header = readFileSync(join(dataDir, 'arca.db')).subarray(0, 16).toString('latin1')
  expect(header).not.toContain('SQLite format 3')

  // Reopening does not show the onboarding again.
  const again = await launch(dataDir)
  await expect(again.win.getByText('Disponible para gastar')).toBeVisible()
  await again.close()
  expect(again.errors).toEqual([])
})
