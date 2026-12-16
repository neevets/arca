import { eur, expect, nav, setup, test } from './fixtures'
import type { Page } from '@playwright/test'

async function quickAdd(
  win: Page,
  opts: { kind?: 'n' | 'i' | 't'; amount: string; category?: string; description?: string },
) {
  await win.keyboard.press(opts.kind ?? 'n')
  const dialog = win.getByRole('dialog', { name: 'Anotar un movimiento' })
  await expect(dialog).toBeVisible()
  await win.keyboard.type(opts.amount)
  if (opts.category) await dialog.getByRole('button', { name: opts.category, exact: true }).click()
  if (opts.description) await dialog.getByLabel('Descripción (opcional)').fill(opts.description)
  await win.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
}

function accountRow(win: Page, name: string) {
  return win
    .getByRole('listitem')
    .filter({ has: win.getByText(name, { exact: true }) })
    .first()
}

test('gasto rápido con el teclado, búsqueda, edición y borrado', async ({ ctx: { win } }) => {
  await setup(win)
  await quickAdd(win, { amount: '42,15', category: 'Alimentación', description: 'Supermercado' })
  await expect(win.getByText('Gasto guardado')).toBeVisible()
  await expect(win.getByRole('region', { name: 'Disponible para gastar' })).toContainText(
    eur('2.057,85 €'),
  )

  await nav(win, 'Movimientos')
  const row = win.locator('li').getByText('Supermercado', { exact: true })
  await expect(row).toBeVisible()
  await win.getByLabel('Buscar movimientos').fill('farmacia')
  await expect(win.getByText('No hay movimientos con estos filtros')).toBeVisible()
  await win.getByLabel('Buscar movimientos').fill('super')
  await expect(row).toBeVisible()

  // Editar el importe.
  await row.click()
  const edit = win.getByRole('dialog', { name: 'Editar gasto' })
  await edit.getByLabel('Importe').fill('50')
  await edit.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(edit).toBeHidden()
  await expect(win.getByText(eur('-50,00 €'))).toBeVisible()

  // Borrar con confirmación (primero se cancela).
  await win.getByRole('button', { name: 'Acciones de Supermercado' }).click()
  await win.getByRole('menuitem', { name: 'Eliminar' }).click()
  await win.getByRole('alertdialog').getByRole('button', { name: 'Cancelar' }).click()
  await expect(row).toBeVisible()
  await win.getByRole('button', { name: 'Acciones de Supermercado' }).click()
  await win.getByRole('menuitem', { name: 'Eliminar' }).click()
  await win.getByRole('alertdialog').getByRole('button', { name: 'Eliminar' }).click()
  await expect(win.getByText('Movimiento eliminado')).toBeVisible()
  await expect(win.getByText('No hay movimientos con estos filtros')).toBeVisible()
})

test('una transferencia mueve dinero sin contar como ingreso ni gasto', async ({
  ctx: { win },
}) => {
  await setup(win)
  await win.keyboard.press('t')
  const dialog = win.getByRole('dialog', { name: 'Anotar un movimiento' })
  await win.keyboard.type('300')
  await dialog.getByLabel('Desde').selectOption({ label: 'Banco' })
  await dialog.getByLabel('Hacia').selectOption({ label: 'Efectivo' })
  await dialog.getByRole('button', { name: 'Guardar transferencia' }).click()
  await expect(dialog).toBeHidden()

  const hero = win.getByRole('region', { name: 'Disponible para gastar' })
  await expect(hero).toContainText(eur('2.100,00 €'))
  await expect(hero.getByText('Gastos este mes').locator('..')).toContainText(eur('0,00 €'))
  await expect(hero.getByText('Ingresos este mes').locator('..')).toContainText(eur('0,00 €'))

  await nav(win, 'Cuentas')
  await expect(accountRow(win, 'Banco')).toContainText(eur('1.700,00 €'))
  await expect(accountRow(win, 'Efectivo')).toContainText(eur('400,00 €'))
})

test('ajustar el saldo deja constancia en el historial', async ({ ctx: { win } }) => {
  await setup(win)
  await nav(win, 'Cuentas')
  await win.getByRole('button', { name: 'Acciones de Efectivo' }).click()
  await win.getByRole('menuitem', { name: 'Ajustar saldo' }).click()
  const dialog = win.getByRole('dialog', { name: 'Ajustar saldo de Efectivo' })
  await dialog.getByLabel('Saldo real de la cuenta').fill('70')
  await dialog.getByLabel('Motivo').selectOption({ label: 'Pérdida' })
  await dialog.getByRole('button', { name: 'Ajustar saldo' }).click()
  await expect(dialog).toBeHidden()
  await expect(accountRow(win, 'Efectivo')).toContainText(eur('70,00 €'))

  await nav(win, 'Movimientos')
  await expect(win.getByText('Ajuste por pérdida')).toBeVisible()
  await expect(win.getByText(eur('-30,00 €'))).toBeVisible()
})

test('los presupuestos avisan al acercarse y al superar el límite', async ({ ctx: { win } }) => {
  await setup(win) // Alimentación: 300 €
  await quickAdd(win, { amount: '250', category: 'Alimentación' })
  await expect(win.getByText('Llevas el 83 % del presupuesto de Alimentación.')).toBeVisible()
  await quickAdd(win, { amount: '100', category: 'Alimentación' })
  await expect(win.getByText('Has superado el presupuesto de Alimentación (117 %).')).toBeVisible()

  await nav(win, 'Presupuestos')
  const row = win
    .getByRole('region', { name: 'Esenciales' })
    .getByRole('listitem')
    .filter({ hasText: 'Alimentación' })
  await expect(row).toContainText('Superado')
  await expect(row).toContainText(eur('Te has pasado 50,00 €'))

  // Fijar un presupuesto nuevo para una categoría sin presupuesto.
  await win
    .getByRole('region', { name: 'Sin presupuesto' })
    .getByRole('listitem')
    .filter({ hasText: 'Transporte' })
    .getByRole('button', { name: 'Fijar presupuesto' })
    .click()
  await win.getByRole('dialog').getByLabel('Cantidad al mes').fill('80')
  await win.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click()
  await expect(win.getByRole('region', { name: 'Esenciales' })).toContainText('Transporte')
})

test('el fondo de emergencia reserva dinero sin contarlo dos veces', async ({ ctx: { win } }) => {
  await setup(win)
  await nav(win, 'Fondo de emergencia')
  await win.getByRole('button', { name: 'Apartar dinero' }).click()
  const dialog = win.getByRole('dialog', { name: 'Fondo de emergencia' })
  await dialog.getByLabel('Cantidad').fill('500')
  await dialog.getByRole('button', { name: 'Apartar' }).last().click()
  await expect(dialog).toBeHidden()
  await expect(win.getByRole('region', { name: 'Estado del fondo' })).toContainText(eur('500,00 €'))

  // No se puede apartar más de lo disponible (2.100 − 500 = 1.600).
  await win.getByRole('button', { name: 'Apartar dinero' }).click()
  await dialog.getByLabel('Cantidad').fill('5000')
  await dialog.getByRole('button', { name: 'Apartar' }).last().click()
  await expect(win.getByText(/Solo tienes .*1\.600,00.* disponibles para apartar/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancelar' }).click()

  await nav(win, 'Resumen')
  const hero = win.getByRole('region', { name: 'Disponible para gastar' })
  await expect(hero).toContainText(eur('1.600,00 €'))
  // El patrimonio no cambia: el dinero sigue en las cuentas.
  await expect(hero.getByText('Patrimonio neto').locator('..')).toContainText(eur('2.100,00 €'))
})
