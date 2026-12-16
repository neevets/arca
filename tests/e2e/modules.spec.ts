import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eur, expect, nav, setup, stubDialogs, test } from './fixtures'

const tmp = () => mkdtempSync(join(tmpdir(), 'arca-files-'))

test('savings goals: create one and set money aside', async ({ ctx: { win } }) => {
  await setup(win)
  await nav(win, 'Objetivos')
  await win.getByRole('button', { name: 'Nuevo objetivo' }).first().click()
  const dialog = win.getByRole('dialog', { name: 'Nuevo objetivo' })
  await dialog.getByLabel('¿Para qué ahorras?').fill('Ordenador')
  await dialog.getByLabel('Cantidad objetivo').fill('1.200')
  await dialog.getByRole('button', { name: 'Crear objetivo' }).click()
  await expect(dialog).toBeHidden()

  const goal = win
    .getByRole('listitem')
    .filter({ has: win.getByRole('heading', { name: 'Ordenador' }) })
  await goal.getByRole('button', { name: 'Apartar' }).click()
  const move = win.getByRole('dialog', { name: 'Ordenador' })
  await move.getByLabel('Cantidad').fill('300')
  await move.getByRole('button', { name: 'Apartar' }).last().click()
  await expect(move).toBeHidden()
  await expect(goal).toContainText(eur('300,00 € de 1.200,00 €'))

  await nav(win, 'Resumen')
  await expect(win.getByRole('region', { name: 'Disponible para gastar' })).toContainText(
    eur('1.800,00 €'),
  )
})

test('bills: create one, mark it paid and see it in movements', async ({ ctx: { win } }) => {
  await setup(win)
  await nav(win, 'Facturas y recibos')
  await win.getByRole('button', { name: 'Nuevo recibo' }).first().click()
  const dialog = win.getByRole('dialog', { name: 'Nuevo recibo o pago periódico' })
  await dialog.getByLabel('Nombre').fill('Luz')
  await dialog.getByLabel('Importe').fill('60')
  await dialog.getByLabel('Tipo de recibo').selectOption({ label: 'Luz' })
  await dialog.getByRole('button', { name: 'Crear' }).click()
  await expect(dialog).toBeHidden()

  const bills = win.getByRole('region', { name: 'Facturas y recibos' })
  await expect(bills).toContainText('Luz')
  await expect(win.getByRole('region', { name: 'Previsión del mes' })).toContainText(eur('60,00 €'))

  await bills.getByRole('button', { name: 'Marcar pagado' }).click()
  const pay = win.getByRole('dialog', { name: 'Luz' })
  await pay.getByLabel('Importe real').fill('63,20')
  await pay.getByRole('button', { name: 'Anotar pago' }).click()
  await expect(pay).toBeHidden()
  await expect(win.getByText('Pago anotado')).toBeVisible()

  await nav(win, 'Movimientos')
  await expect(win.locator('li').getByText('Luz', { exact: true })).toBeVisible()
  await expect(win.getByText(eur('-63,20 €'))).toBeVisible()
})

test('debts: a payment lowers what is owed and records the expense', async ({ ctx: { win } }) => {
  await setup(win)
  await nav(win, 'Deudas')
  await win.getByRole('button', { name: 'Nueva deuda' }).first().click()
  const dialog = win.getByRole('dialog', { name: 'Nueva deuda' })
  await dialog.getByLabel('Nombre').fill('Préstamo coche')
  await dialog.getByLabel('Cantidad pendiente al empezar').fill('1.000')
  await dialog.getByLabel('Interés anual (TIN, %)').fill('0')
  await dialog.getByLabel('Cuota mensual').fill('100')
  await dialog.getByRole('button', { name: 'Crear deuda' }).click()
  await expect(dialog).toBeHidden()

  const debt = win
    .getByRole('listitem')
    .filter({ has: win.getByRole('heading', { name: 'Préstamo coche' }) })
  await expect(debt).toContainText(eur('1.000,00 € pendientes'))
  await debt.getByRole('button', { name: 'Registrar pago' }).click()
  const pay = win.getByRole('dialog', { name: 'Pago de Préstamo coche' })
  await pay.getByRole('button', { name: 'Registrar pago' }).click()
  await expect(pay).toBeHidden()
  await expect(debt).toContainText(eur('900,00 € pendientes'))

  await nav(win, 'Resumen')
  const hero = win.getByRole('region', { name: 'Disponible para gastar' })
  await expect(hero).toContainText(eur('2.000,00 €'))
  // Net worth = 2,000 in accounts − 900 of debt.
  await expect(hero.getByText('Patrimonio neto').locator('..')).toContainText(eur('1.100,00 €'))
})

test('import and export movements as CSV, and attach a file', async ({ ctx: { win }, dataDir }) => {
  await setup(win)
  const dir = tmp()
  const csv = join(dir, 'banco.csv')
  writeFileSync(
    csv,
    'Fecha;Concepto;Importe\n01/12/2026;Panadería;-3,50\n02/12/2026;Devolución tienda;20,00\n',
  )
  await stubDialogs(dataDir, { open: csv })

  await nav(win, 'Movimientos')
  await win.getByRole('button', { name: 'Importar CSV' }).click()
  const dialog = win.getByRole('dialog', { name: 'Importar movimientos desde CSV' })
  await dialog.getByRole('button', { name: 'Elegir archivo CSV' }).click()
  await expect(dialog).toContainText('2 filas con datos')
  await dialog.getByRole('button', { name: 'Importar 2 filas' }).click()
  await expect(dialog).toContainText('Se han importado 2 movimientos.')
  await dialog.getByRole('button', { name: 'Cerrar' }).last().click()
  await expect(win.locator('li').getByText('Panadería', { exact: true })).toBeVisible()

  // Importing the same file again creates no duplicates.
  await win.getByRole('button', { name: 'Importar CSV' }).click()
  await dialog.getByRole('button', { name: 'Elegir archivo CSV' }).click()
  await dialog.getByRole('button', { name: 'Importar 2 filas' }).click()
  await expect(dialog).toContainText('Se han omitido 2 que ya existían.')
  await dialog.getByRole('button', { name: 'Cerrar' }).last().click()

  const out = join(dir, 'export.csv')
  await stubDialogs(dataDir, { save: out })
  await win.getByRole('button', { name: 'Exportar CSV' }).click()
  await expect(win.getByText('4 movimientos exportados.')).toBeVisible()
  const exported = readFileSync(out, 'utf8')
  expect(exported).toContain('Panadería')
  expect(exported).toContain('-3,50')

  const ticket = join(dir, 'ticket.pdf')
  writeFileSync(ticket, '%PDF-1.4\n% prueba\n')
  await stubDialogs(dataDir, { open: ticket })
  await win.locator('li').getByText('Panadería', { exact: true }).click()
  const edit = win.getByRole('dialog', { name: 'Editar gasto' })
  await edit.getByRole('button', { name: 'Adjuntar archivo' }).click()
  await expect(edit.getByText('ticket.pdf')).toBeVisible()
  await edit.getByRole('button', { name: 'Cerrar' }).first().click()
  await expect(win.getByText('Adjuntos:')).toHaveCount(1)
})

test('reports: period totals and export to CSV and PDF', async ({ ctx: { win }, dataDir }) => {
  await setup(win)
  await win.keyboard.press('n')
  await win.keyboard.type('80')
  await win.keyboard.press('Enter')
  await expect(win.getByText('Gasto guardado')).toBeVisible()

  await nav(win, 'Informes')
  await win.getByRole('radio', { name: 'Este mes' }).click()
  await expect(win.getByRole('region', { name: 'Totales del periodo' })).toContainText(
    eur('80,00 €'),
  )

  const dir = tmp()
  await stubDialogs(dataDir, { save: join(dir, 'informe.csv') })
  await win.getByRole('button', { name: 'CSV' }).click()
  await expect(win.getByText('Informe exportado en CSV.')).toBeVisible()
  expect(readFileSync(join(dir, 'informe.csv'), 'utf8')).toContain('Mes;Ingresos;Gastos')

  await stubDialogs(dataDir, { save: join(dir, 'informe.pdf') })
  await win.getByRole('button', { name: 'PDF' }).click()
  await expect(win.getByText('Informe guardado en PDF.')).toBeVisible()
  expect(existsSync(join(dir, 'informe.pdf'))).toBe(true)
  expect(readFileSync(join(dir, 'informe.pdf')).subarray(0, 5).toString()).toBe('%PDF-')
})

test('every section loads without errors in light and dark mode', async ({ ctx: { win } }) => {
  await setup(win)
  for (const theme of ['Modo oscuro', 'Modo claro']) {
    for (const page of [
      'Resumen',
      'Movimientos',
      'Cuentas',
      'Presupuestos',
      'Fondo de emergencia',
      'Objetivos',
      'Facturas y recibos',
      'Deudas',
      'Informes',
      'Ajustes',
    ]) {
      await nav(win, page)
      await expect(win.getByRole('heading', { level: 1 })).toBeVisible()
    }
    await win.getByRole('button', { name: theme }).click()
  }
  // The sidebar collapses and expands.
  await win.getByRole('button', { name: 'Plegar menú' }).click()
  await expect(win.getByRole('button', { name: 'Mostrar menú' })).toBeVisible()
  await win.getByRole('button', { name: 'Mostrar menú' }).click()
})

test('the accent color can be changed and is kept after restarting', async ({ ctx: { win } }) => {
  await setup(win)
  const brand = () =>
    win.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand-soft'))
  const pink = await brand()
  await nav(win, 'Ajustes')
  await win.getByRole('button', { name: 'Lavanda' }).click()
  await expect(win.getByRole('button', { name: 'Lavanda' })).toHaveAttribute('aria-pressed', 'true')
  const lavender = await brand()
  expect(lavender).not.toBe(pink)
  await win.reload()
  await expect(win.getByText('Disponible para gastar')).toBeVisible()
  expect(await brand()).toBe(lavender)
})

test('updates: a published version downloads and installs from the sidebar', async ({
  ctx: { win },
  dataDir,
}) => {
  await setup(win)
  await nav(win, 'Ajustes')
  const updates = win.getByRole('region', { name: 'Actualizaciones' })
  // The test build cannot update itself and says so instead of offering a button.
  await expect(updates).toContainText('no se actualiza sola')
  await expect(win.getByRole('button', { name: 'Actualizar Arca' })).toBeHidden()

  await stubDialogs(dataDir, { update: '9.9.9' })
  await win.reload()
  await nav(win, 'Ajustes')
  await expect(updates.getByRole('status')).toHaveText(
    'La versión 9.9.9 está lista. Se instalará cuando cierres Arca.',
  )

  // Turning automatic updates off is remembered.
  const auto = updates.getByRole('switch', { name: 'Actualizar automáticamente' })
  await expect(auto).toBeChecked()
  await auto.click()
  await win.reload()
  await nav(win, 'Ajustes')
  await expect(auto).not.toBeChecked()

  await win.getByRole('button', { name: 'Actualizar Arca' }).click()
  const dialog = win.getByRole('alertdialog')
  await expect(dialog).toContainText('¿Instalar la versión 9.9.9?')
  await dialog.getByRole('button', { name: 'Reiniciar y actualizar' }).click()
  await expect.poll(() => existsSync(join(dataDir, 'e2e-update-installed'))).toBe(true)
  expect(readFileSync(join(dataDir, 'e2e-update-installed'), 'utf8')).toBe('9.9.9')
})
