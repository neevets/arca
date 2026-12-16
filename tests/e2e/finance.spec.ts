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

test('quick expense from the keyboard, search, edit and delete', async ({ ctx: { win } }) => {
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

  // Edit the amount.
  await row.click()
  const edit = win.getByRole('dialog', { name: 'Editar gasto' })
  await edit.getByLabel('Importe').fill('50')
  await edit.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(edit).toBeHidden()
  await expect(win.getByText(eur('-50,00 €'))).toBeVisible()

  // Delete with confirmation (cancelled first).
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

test('saving, editing and deleting a movement can be undone from its toast', async ({
  ctx: { win },
}) => {
  await setup(win)
  const hero = win.getByRole('region', { name: 'Disponible para gastar' })
  const toast = (text: string) => win.getByRole('status').filter({ hasText: text })

  // A new expense says what was saved, and "Deshacer" deletes it again.
  await quickAdd(win, { amount: '42,15', category: 'Alimentación', description: 'Supermercado' })
  await expect(toast('Gasto guardado')).toContainText(eur('42,15 €, Supermercado, Banco'))
  await expect(hero).toContainText(eur('2.057,85 €'))
  await toast('Gasto guardado').getByRole('button', { name: 'Deshacer' }).click()
  await expect(toast('Movimiento deshecho')).toBeVisible()
  await expect(hero).toContainText(eur('2.100,00 €'))

  // An edit can be taken back to the previous amount.
  await quickAdd(win, { amount: '42,15', category: 'Alimentación', description: 'Supermercado' })
  await nav(win, 'Movimientos')
  const row = win.locator('li').filter({ hasText: 'Supermercado' })
  await row.getByText('Supermercado', { exact: true }).click()
  const edit = win.getByRole('dialog', { name: 'Editar gasto' })
  await edit.getByLabel('Importe').fill('50')
  await edit.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(row).toContainText(eur('-50,00 €'))
  await toast('Movimiento actualizado').getByRole('button', { name: 'Deshacer' }).click()
  await expect(toast('Cambios deshechos')).toBeVisible()
  await expect(row).toContainText(eur('-42,15 €'))

  // A deleted movement folds away and comes back with "Deshacer".
  await win.getByRole('button', { name: 'Acciones de Supermercado' }).click()
  await win.getByRole('menuitem', { name: 'Eliminar' }).click()
  await expect(win.getByRole('alertdialog')).not.toContainText('no se puede deshacer')
  await win.getByRole('alertdialog').getByRole('button', { name: 'Eliminar' }).click()
  await expect(row).toHaveCount(0)
  await toast('Movimiento eliminado').getByRole('button', { name: 'Deshacer' }).click()
  await expect(toast('Movimiento recuperado')).toBeVisible()
  await expect(row).toContainText(eur('-42,15 €'))
})

test('a transfer moves money without counting as income or expense', async ({ ctx: { win } }) => {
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

test('a balance adjustment is kept in the history', async ({ ctx: { win } }) => {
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

test('budgets warn when close to and over the limit', async ({ ctx: { win } }) => {
  await setup(win) // Food budget: 300 €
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

  // Set a new budget for a category without one.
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

test('the emergency fund reserves money without counting it twice', async ({ ctx: { win } }) => {
  await setup(win)
  await nav(win, 'Fondo de emergencia')
  await win.getByRole('button', { name: 'Apartar dinero' }).click()
  const dialog = win.getByRole('dialog', { name: 'Fondo de emergencia' })
  await dialog.getByLabel('Cantidad').fill('500')
  await dialog.getByRole('button', { name: 'Apartar' }).last().click()
  await expect(dialog).toBeHidden()
  await expect(win.getByRole('region', { name: 'Estado del fondo' })).toContainText(eur('500,00 €'))

  // Cannot set aside more than is available (2,100 − 500 = 1,600).
  await win.getByRole('button', { name: 'Apartar dinero' }).click()
  await dialog.getByLabel('Cantidad').fill('5000')
  await dialog.getByRole('button', { name: 'Apartar' }).last().click()
  await expect(win.getByText(/Solo tienes .*1\.600,00.* disponibles para apartar/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancelar' }).click()

  await nav(win, 'Resumen')
  const hero = win.getByRole('region', { name: 'Disponible para gastar' })
  await expect(hero).toContainText(eur('1.600,00 €'))
  // Net worth does not change: the money is still in the accounts.
  await expect(hero.getByText('Patrimonio neto').locator('..')).toContainText(eur('2.100,00 €'))
})
