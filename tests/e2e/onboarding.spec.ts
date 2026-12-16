import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { eur, expect, launch, nav, test } from './fixtures'

test('el asistente inicial configura cuentas, presupuesto, objetivo y fondo', async ({
  ctx: { win },
}) => {
  const next = () => win.getByRole('button', { name: /^(Continuar|Empezar a usar Arca)$/ }).click()
  await win.getByLabel('¿Cómo te llamas?').fill('Carmen')
  await next()
  await next() // moneda: euro
  const balances = win.getByLabel('Saldo actual')
  await balances.nth(0).fill('2.450,30')
  await balances.nth(1).fill('120')
  await next()
  await win.getByLabel('Importe al mes').fill('1850')
  await next()
  await win.getByLabel('Alimentación').fill('300')
  await next()
  await win.getByLabel('¿Para qué ahorras?').fill('Vacaciones')
  await win.getByLabel('Cantidad objetivo').fill('1500')
  await next()
  await win.getByLabel('¿Cuánto tienes ya apartado?').fill('800')
  await next()
  // Validación: la contraseña de las copias es obligatoria si se activan.
  await next()
  await expect(win.getByText('Debe tener al menos 8 caracteres.')).toBeVisible()
  await win.getByLabel('Contraseña de las copias', { exact: true }).fill('frase segura larga')
  await win.getByLabel('Repite la contraseña').fill('frase segura larga')
  await next()

  await expect(win.getByRole('heading', { name: /, Carmen$/ })).toBeVisible()
  // 2.570,30 en cuentas − 800 apartados = 1.770,30 disponibles.
  const hero = win.getByRole('region', { name: 'Disponible para gastar' })
  await expect(hero).toContainText(eur('1.770,30 €'))
  await expect(hero).toContainText(eur('2.570,30 €'))
  await expect(hero).toContainText(eur('800,00 €'))

  await nav(win, 'Objetivos')
  await expect(win.getByRole('heading', { name: 'Vacaciones' })).toBeVisible()
  await nav(win, 'Presupuestos')
  await expect(win.getByRole('region', { name: 'Esenciales' })).toContainText('Alimentación')
  await nav(win, 'Facturas y recibos')
  await expect(win.getByText('Nómina', { exact: true })).toBeVisible()
})

test('se pueden omitir todos los pasos y la base de datos queda cifrada', async ({
  ctx: { win, app },
  dataDir,
}) => {
  for (let i = 0; i < 8; i++) await win.getByRole('button', { name: 'Omitir' }).click()
  await expect(win.getByText('Anota tu primer movimiento')).toBeVisible()
  await app.close()

  // El archivo no es un SQLite legible: está cifrado.
  const header = readFileSync(join(dataDir, 'data', 'arca.db'))
    .subarray(0, 16)
    .toString('latin1')
  expect(header).not.toContain('SQLite format 3')

  // Al volver a abrir no se repite el asistente.
  const again = await launch(dataDir)
  await expect(again.win.getByText('Disponible para gastar')).toBeVisible()
  await again.app.close()
  expect(again.errors).toEqual([])
})
