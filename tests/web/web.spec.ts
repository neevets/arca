import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  return errors
}

/** Goes through the onboarding with only a name and one account. */
async function onboard(page: Page) {
  await page.goto('/')
  const next = () => page.getByRole('button', { name: /^(Continuar|Empezar)$/ }).click()
  await page.getByLabel('¿Cómo te llamas?').fill('Carmen')
  await next()
  await page.getByLabel('Saldo actual').nth(0).fill('1.000')
  await next()
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Omitir' }).click()
  await expect(page.getByRole('heading', { name: /, Carmen$/ })).toBeVisible()
}

/** Every file Arca keeps in the browser's private storage, as text. */
async function storedFiles(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const texts: string[] = []
    async function walk(dir: FileSystemDirectoryHandle) {
      for await (const handle of (
        dir as unknown as { values(): AsyncIterable<FileSystemHandle> }
      ).values()) {
        if (handle.kind === 'directory') await walk(handle as FileSystemDirectoryHandle)
        else {
          const file = await (handle as FileSystemFileHandle).getFile()
          texts.push(new TextDecoder('latin1').decode(await file.arrayBuffer()))
        }
      }
    }
    await walk(await navigator.storage.getDirectory())
    return texts
  })
}

test('the data stays in the browser, encrypted, across reloads', async ({ page }) => {
  const errors = watchErrors(page)
  await onboard(page)
  await page.reload()
  await expect(page.getByRole('heading', { name: /, Carmen$/ })).toBeVisible()
  await expect(page.getByText('Disponible para gastar')).toBeVisible()

  const files = await storedFiles(page)
  expect(files.length).toBeGreaterThan(0)
  for (const text of files) {
    expect(text).not.toContain('SQLite format 3')
    expect(text).not.toContain('Carmen')
  }
  expect(errors).toEqual([])
})

test('a second tab is told the data is open elsewhere', async ({ page, context }) => {
  await onboard(page)
  const second = await context.newPage()
  await second.goto('/')
  await expect(second.getByText('Arca ya está abierta en otra pestaña')).toBeVisible()
})

test('files go through the browser: CSV export, backup download and restore', async ({ page }) => {
  const errors = watchErrors(page)
  await onboard(page)

  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Movimientos', exact: true })
    .click()
  const csv = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Exportar CSV' }).click()
  const exported = await csv
  expect(exported.suggestedFilename()).toMatch(/\.csv$/)
  expect(readFileSync(await exported.path(), 'utf8')).toContain('Saldo inicial')

  await page.getByRole('navigation').getByRole('button', { name: 'Ajustes', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Actualizaciones' })).toHaveCount(0)
  await expect(page.getByText('Carpeta de datos')).toHaveCount(0)
  await expect(page.getByText('Copias automáticas')).toHaveCount(0)

  await page.getByRole('button', { name: 'Descargar una copia' }).click()
  const create = page.getByRole('dialog', { name: 'Contraseña de la copia' })
  await create.getByLabel('Contraseña', { exact: true }).fill('copia segura 2026')
  await create.getByLabel('Repite la contraseña').fill('copia segura 2026')
  const backup = page.waitForEvent('download')
  await create.getByRole('button', { name: 'Crear copia' }).click()
  const downloaded = await backup
  expect(downloaded.suggestedFilename()).toMatch(/\.arcabackup$/)
  const backupPath = await downloaded.path()
  await expect(page.getByText('Copia descargada')).toBeVisible()

  // Change the name, then restore the copy: the old name comes back.
  const profile = page.getByRole('region', { name: 'Perfil' })
  await profile.getByLabel('Tu nombre').fill('Otra')
  await profile.getByRole('button', { name: 'Guardar perfil' }).click()
  await expect(page.getByText('Perfil guardado')).toBeVisible()

  await page.getByRole('button', { name: 'Restaurar una copia' }).click()
  const restore = page.getByRole('dialog', { name: 'Restaurar una copia de seguridad' })
  await restore.getByLabel('Contraseña de la copia').fill('copia segura 2026')
  const chooser = page.waitForEvent('filechooser')
  await restore.getByRole('button', { name: 'Elegir copia y restaurar' }).click()
  await (await chooser).setFiles(backupPath)
  await expect(
    page.getByText('Copia restaurada. Tus datos son ahora los de la copia.'),
  ).toBeVisible()
  await expect(profile.getByLabel('Tu nombre')).toHaveValue('Carmen')
  expect(errors).toEqual([])
})

test('attachments open in a new tab and reports print to PDF', async ({ page }) => {
  const errors = watchErrors(page)
  await page.addInitScript(() => {
    window.print = () => {
      ;(window as unknown as { printed: number }).printed = 1
    }
  })
  await onboard(page)
  await page.keyboard.press('n')
  await page.keyboard.type('80')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Gasto guardado')).toBeVisible()

  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Movimientos', exact: true })
    .click()
  await page.locator('li').filter({ hasText: /80,00/ }).first().click()
  const edit = page.getByRole('dialog', { name: 'Editar gasto' })
  const chooser = page.waitForEvent('filechooser')
  await edit.getByRole('button', { name: 'Adjuntar archivo' }).click()
  await (
    await chooser
  ).setFiles({
    name: 'ticket.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Ticket de la compra'),
  })
  await expect(edit.getByRole('button', { name: 'ticket.txt', exact: true })).toBeVisible()
  const tab = page.waitForEvent('popup')
  await edit.getByRole('button', { name: 'ticket.txt', exact: true }).click()
  const opened = await tab
  await expect(opened.getByText('Ticket de la compra')).toBeVisible()
  expect(opened.url()).toMatch(/^blob:/)
  await opened.close()
  await edit.getByRole('button', { name: 'Cerrar' }).first().click()

  await page.getByRole('navigation').getByRole('button', { name: 'Informes', exact: true }).click()
  await page.getByRole('button', { name: 'PDF' }).click()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { printed?: number }).printed))
    .toBe(1)
  expect(errors).toEqual([])
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('the tab bar, the "Más" sheet and recording an expense', async ({ page }) => {
    const errors = watchErrors(page)
    await onboard(page)
    const tabs = page.getByRole('navigation', { name: 'Secciones' })
    await expect(tabs).toHaveCount(1)

    await tabs.getByRole('button', { name: 'Anotar un movimiento' }).click()
    const add = page.getByRole('dialog', { name: 'Anotar un movimiento' })
    await add.getByLabel('Importe').fill('12,40')
    await add.getByRole('button', { name: 'Alimentación' }).click()
    await add.getByRole('button', { name: 'Guardar gasto' }).click()
    await expect(page.getByText('Gasto guardado')).toBeVisible()

    await tabs.getByRole('button', { name: 'Movimientos', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Movimientos' })).toBeVisible()
    await expect(page.getByText('-12,40', { exact: false })).toBeVisible()

    await tabs.getByRole('button', { name: 'Más', exact: true }).click()
    await page
      .getByRole('dialog', { name: 'Más secciones' })
      .getByRole('button', { name: 'Informes' })
      .click()
    await expect(page.getByRole('heading', { name: 'Informes' })).toBeVisible()
    await expect(tabs.getByRole('button', { name: 'Más', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    )

    // Nothing is wider than the screen.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBe(0)
    expect(errors).toEqual([])
  })
})

test('installed on the home screen, it opens without a connection', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://localhost:4174',
    locale: 'es-ES',
    serviceWorkers: 'allow',
  })
  const page = await context.newPage()
  const errors = watchErrors(page)
  await onboard(page)

  const manifest = await page.request.get('/manifest.webmanifest')
  expect(manifest.ok()).toBe(true)
  expect((await manifest.json()).display).toBe('standalone')
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    'href',
    '/icons/apple-touch-icon.png',
  )

  // Once the service worker has kept Arca's files, the network is not needed.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller)
      await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r))
  })
  const failed: string[] = []
  page.on('requestfailed', (r) => failed.push(new URL(r.url()).pathname))
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: /, Carmen$/ })).toBeVisible()
  await expect(page.getByText('Disponible para gastar')).toBeVisible()
  // Only the question to Google (is sign-in set up?) needs the network.
  expect(failed.filter((p) => p !== '/api/google-token')).toEqual([])
  expect(errors.filter((e) => !e.includes('ERR_INTERNET_DISCONNECTED'))).toEqual([])
  await context.close()
})
