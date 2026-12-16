import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, launch, nav, setup, stubDialogs, test } from './fixtures'

test('contraseña maestra: la app arranca bloqueada y la valida', async ({ ctx, dataDir }) => {
  const { win } = ctx
  await setup(win)
  await nav(win, 'Ajustes')
  await win.getByRole('button', { name: 'Poner contraseña maestra' }).click()
  const dialog = win.getByRole('dialog', { name: 'Poner contraseña maestra' })
  await dialog.getByLabel('Nueva contraseña', { exact: true }).fill('corto')
  await dialog.getByRole('button', { name: 'Guardar contraseña' }).click()
  await expect(dialog).toContainText('Debe tener al menos 8 caracteres.')
  await dialog.getByLabel('Nueva contraseña', { exact: true }).fill('mi frase secreta')
  await dialog.getByLabel('Repite la nueva contraseña').fill('mi frase secreta')
  await dialog.getByRole('button', { name: 'Guardar contraseña' }).click()
  await expect(win.getByText('Contraseña maestra guardada')).toBeVisible()
  await ctx.app.close()

  const again = await launch(dataDir)
  try {
    await expect(again.win.getByRole('heading', { name: 'Abre Arca' })).toBeVisible()
    await again.win.getByLabel('Contraseña maestra').fill('otra cosa')
    await again.win.getByRole('button', { name: 'Abrir' }).click()
    await expect(again.win.getByText('La contraseña no es correcta')).toBeVisible()
    await again.win.getByLabel('Contraseña maestra').fill('mi frase secreta')
    await again.win.getByRole('button', { name: 'Abrir' }).click()
    await expect(again.win.getByText('Disponible para gastar')).toBeVisible()
  } finally {
    await again.app.close()
  }
  expect(again.errors).toEqual([])
})

test('PIN: bloquea la pantalla y solo se desbloquea con el PIN correcto', async ({
  ctx: { win },
}) => {
  await setup(win)
  await nav(win, 'Ajustes')
  await win.getByRole('button', { name: 'Activar PIN' }).click()
  const dialog = win.getByRole('dialog', { name: 'PIN de bloqueo' })
  await dialog.getByLabel('Nuevo PIN (4 a 8 cifras)').fill('2468')
  await dialog.getByLabel('Repite el PIN').fill('2468')
  await dialog.getByRole('button', { name: 'Guardar PIN' }).click()
  await expect(win.getByText('PIN guardado')).toBeVisible()

  await win.getByRole('button', { name: 'Bloquear pantalla' }).click()
  await expect(win.getByText('Disponible para gastar')).toBeHidden()
  await win.getByLabel('PIN').fill('1111')
  await win.getByRole('button', { name: 'Desbloquear' }).click()
  await expect(win.getByText('PIN incorrecto.')).toBeVisible()
  await win.getByLabel('PIN').fill('2468')
  await win.getByRole('button', { name: 'Desbloquear' }).click()
  await expect(win.getByRole('heading', { name: 'Ajustes' })).toBeVisible()
})

test('copia de seguridad cifrada y restauración', async ({ ctx: { win, app }, dataDir }) => {
  await setup(win)
  const folder = mkdtempSync(join(tmpdir(), 'arca-copias-'))
  await stubDialogs(app, { open: folder })

  await nav(win, 'Ajustes')
  await win.getByRole('button', { name: 'Cambiar carpeta' }).click()
  await expect(win.getByText(folder)).toBeVisible()
  await win.getByLabel('Contraseña de las copias').fill('copia segura 2026')
  await win.getByRole('button', { name: 'Guardar configuración' }).click()
  await expect(win.getByText('Copias de seguridad configuradas')).toBeVisible()

  await win.getByRole('button', { name: 'Hacer una copia ahora' }).click()
  await expect(win.getByText(/Copia guardada en/)).toBeVisible()
  const backups = readdirSync(folder).filter((f) => f.endsWith('.arcabackup'))
  expect(backups.length).toBeGreaterThan(0)
  const backup = join(folder, backups.sort().at(-1)!)

  // Un movimiento posterior a la copia…
  await win.keyboard.press('n')
  await win.keyboard.type('2,50')
  await win.getByRole('dialog').getByLabel('Descripción (opcional)').fill('Café')
  await win.keyboard.press('Enter')
  await nav(win, 'Movimientos')
  await expect(win.locator('li').getByText('Café', { exact: true })).toBeVisible()

  // …desaparece al restaurar.
  await stubDialogs(app, { open: backup })
  await nav(win, 'Ajustes')
  await win.getByRole('button', { name: 'Restaurar una copia' }).click()
  const dialog = win.getByRole('dialog', { name: 'Restaurar una copia de seguridad' })
  await dialog.getByLabel('Contraseña de la copia').fill('no es esta')
  await dialog.getByRole('button', { name: 'Elegir copia y restaurar' }).click()
  await expect(
    win.getByText('La contraseña no es correcta o el archivo está dañado.'),
  ).toBeVisible()
  await dialog.getByLabel('Contraseña de la copia').fill('copia segura 2026')
  await dialog.getByRole('button', { name: 'Elegir copia y restaurar' }).click()
  await expect(
    win.getByText('Copia restaurada. Tus datos son ahora los de la copia.'),
  ).toBeVisible()

  await nav(win, 'Movimientos')
  await expect(win.locator('li').getByText('Saldo inicial').first()).toBeVisible()
  await expect(win.locator('li').getByText('Café', { exact: true })).toHaveCount(0)
  // Se guardó el estado anterior por seguridad.
  expect(readdirSync(join(dataDir, 'data', 'antes-de-restaurar')).length).toBe(1)
})
