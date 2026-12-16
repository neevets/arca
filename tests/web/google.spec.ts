import { expect, test, type BrowserContext, type Page } from '@playwright/test'

/**
 * Google is replaced by a fake that behaves like it: the sign-in page sends the browser
 * back to /oauth.html with a code, /api/google-token hands out tokens, and Drive keeps
 * files in memory. Two browser contexts are two phones with nothing in common but the
 * Google account.
 */
interface Stored {
  id: string
  name: string
  bytes: Buffer
  modifiedTime: string
}

class FakeGoogle {
  files = new Map<string, Stored>()
  private next = 1
  issued = 0

  idToken(email: string) {
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
    return `${part({ alg: 'none' })}.${part({ email })}.sig`
  }

  async install(ctx: BrowserContext) {
    await ctx.route('**/api/google-token', async (route) => {
      const req = route.request()
      if (req.method() === 'GET') return route.fulfill({ json: { clientId: 'test-client' } })
      const body = req.postDataJSON() as { grant: string; code?: string; verifier?: string }
      if (body.grant === 'code') {
        expect(body.code).toBe('code-from-google')
        expect(body.verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/)
        this.issued += 1
        return route.fulfill({
          json: {
            access_token: `access-${this.issued}`,
            expires_in: 3600,
            refresh_token: `1//refresh-${this.issued}`,
            id_token: this.idToken('carmen@gmail.com'),
          },
        })
      }
      return route.fulfill({ json: { access_token: 'access-renewed', expires_in: 3600 } })
    })

    await ctx.route('https://accounts.google.com/**', (route) => {
      const url = new URL(route.request().url())
      expect(url.searchParams.get('scope')).toContain('drive.appdata')
      expect(url.searchParams.get('code_challenge_method')).toBe('S256')
      const back = new URL(url.searchParams.get('redirect_uri')!)
      back.searchParams.set('code', 'code-from-google')
      back.searchParams.set('state', url.searchParams.get('state')!)
      return route.fulfill({ status: 302, headers: { location: back.toString() } })
    })

    await ctx.route('https://www.googleapis.com/**', async (route) => {
      const req = route.request()
      expect(req.headers()['authorization']).toMatch(/^Bearer access-/)
      const url = new URL(req.url())
      const now = new Date().toISOString()
      if (url.pathname === '/drive/v3/files' && req.method() === 'GET') {
        expect(url.searchParams.get('spaces')).toBe('appDataFolder')
        const files = [...this.files.values()].map(({ id, name, modifiedTime }) => ({
          id,
          name,
          modifiedTime,
        }))
        return route.fulfill({ json: { files } })
      }
      const media = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/)
      if (media && url.searchParams.get('alt') === 'media') {
        return route.fulfill({ body: this.files.get(media[1]!)!.bytes })
      }
      const patch = url.pathname.match(/^\/upload\/drive\/v3\/files\/([^/]+)$/)
      if (patch && req.method() === 'PATCH') {
        const file = this.files.get(patch[1]!)!
        file.bytes = req.postDataBuffer()!
        file.modifiedTime = now
        return route.fulfill({ json: { id: file.id } })
      }
      if (url.pathname === '/upload/drive/v3/files' && req.method() === 'POST') {
        const raw = req.postDataBuffer()!
        const boundary = req.headers()['content-type']!.split('boundary=')[1]!
        const parts = raw.toString('latin1').split(`--${boundary}`)
        const meta = JSON.parse(parts[1]!.split('\r\n\r\n')[1]!.trim()) as {
          name: string
          parents: string[]
        }
        expect(meta.parents).toEqual(['appDataFolder'])
        const content = parts[2]!.slice(parts[2]!.indexOf('\r\n\r\n') + 4, -2)
        const id = `file-${this.next++}`
        this.files.set(id, {
          id,
          name: meta.name,
          bytes: Buffer.from(content, 'latin1'),
          modifiedTime: now,
        })
        return route.fulfill({ json: { id } })
      }
      return route.fulfill({ status: 404, json: { error: 'unexpected' } })
    })
  }

  named(name: string) {
    return [...this.files.values()].find((f) => f.name === name)
  }
}

async function onboard(page: Page) {
  await page.goto('/')
  const next = () => page.getByRole('button', { name: /^(Continuar|Empezar a usar Arca)$/ }).click()
  await page.getByLabel('¿Cómo te llamas?').fill('Carmen')
  await next()
  await next()
  await page.getByLabel('Saldo actual').nth(0).fill('1.000')
  await next()
  for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'Omitir' }).click()
  await expect(page.getByRole('heading', { name: /, Carmen$/ })).toBeVisible()
}

test('a new phone gets everything back by signing in with Google', async ({ browser }) => {
  const google = new FakeGoogle()

  // The first phone: set up, connect Google Drive and record an expense.
  const first = await browser.newContext({ locale: 'es-ES', timezoneId: 'Europe/Madrid' })
  await google.install(first)
  const a = await first.newPage()
  await onboard(a)
  await a.keyboard.press('n')
  const add = a.getByRole('dialog', { name: 'Anotar un movimiento' })
  await a.keyboard.type('42,15')
  await add.getByLabel('Descripción (opcional)').fill('Farmacia')
  await add.getByRole('button', { name: 'Guardar gasto' }).click()
  await expect(add).toBeHidden()

  await a.getByRole('button', { name: 'Ajustes' }).click()
  const card = a
    .getByRole('region', { name: 'Copia en Google Drive' })
    .or(a.locator('[aria-labelledby="cloud-title"]'))
  await card.getByRole('button', { name: 'Conectar con Google' }).click()
  await expect(card).toContainText('Conectada a carmen@gmail.com')
  await expect(card).toContainText('Última copia:')

  // Drive holds the copy and its key, and the copy is encrypted.
  const copy = google.named('arca.arcabackup')!
  expect(copy.bytes.length).toBeGreaterThan(100)
  expect(copy.bytes.toString('latin1')).not.toContain('Farmacia')
  expect(copy.bytes.toString('latin1')).not.toContain('Carmen')
  expect(google.named('arca.key')!.bytes.toString()).toMatch(/^[A-Za-z0-9_-]{43}$/)

  // Later changes go up on their own.
  const before = copy.bytes
  await a.keyboard.press('n')
  await a.keyboard.type('5')
  await a.getByRole('dialog').getByRole('button', { name: 'Guardar gasto' }).click()
  await expect
    .poll(() => google.named('arca.arcabackup')!.bytes.equals(before), {
      timeout: 20_000,
    })
    .toBe(false)
  await first.close()

  // The new phone: nothing set up, only the Google account.
  const second = await browser.newContext({ locale: 'es-ES', timezoneId: 'Europe/Madrid' })
  await google.install(second)
  const b = await second.newPage()
  await b.goto('/')
  await b.getByRole('button', { name: 'Recuperar con Google' }).click()
  await expect(b.getByRole('heading', { name: /, Carmen$/ })).toBeVisible()
  await expect(b.getByText('Datos recuperados de Google Drive')).toBeVisible()
  await b.getByRole('navigation').getByRole('button', { name: 'Movimientos' }).click()
  await expect(b.getByText('Farmacia', { exact: true })).toBeVisible()

  // It stays connected with its own sign-in, ready to keep the copy up to date.
  await b.getByRole('button', { name: 'Ajustes' }).click()
  await expect(b.locator('[aria-labelledby="cloud-title"]')).toContainText(
    'Conectada a carmen@gmail.com',
  )
  await second.close()
})

test('connecting a phone that already has data asks which data to keep', async ({ browser }) => {
  const google = new FakeGoogle()
  const ctx = await browser.newContext({ locale: 'es-ES', timezoneId: 'Europe/Madrid' })
  await google.install(ctx)
  google.files.set('old-copy', {
    id: 'old-copy',
    name: 'arca.arcabackup',
    bytes: Buffer.from('not a real copy'),
    modifiedTime: '2026-11-02T10:00:00.000Z',
  })
  google.files.set('old-key', {
    id: 'old-key',
    name: 'arca.key',
    bytes: Buffer.from('A'.repeat(43)),
    modifiedTime: '2026-11-02T10:00:00.000Z',
  })
  const page = await ctx.newPage()
  await onboard(page)
  await page.getByRole('button', { name: 'Ajustes' }).click()
  await page.getByRole('button', { name: 'Conectar con Google' }).click()
  const ask = page.getByRole('dialog', { name: 'Ya hay una copia en tu Google Drive' })
  await expect(ask).toContainText('2 de noviembre de 2026')
  await ask.getByRole('button', { name: 'Usar los datos de aquí' }).click()
  await expect(ask).toBeHidden()
  await expect(page.locator('[aria-labelledby="cloud-title"]')).toContainText('Última copia:')
  // The old copy was replaced by this phone's data, under the key that was already there.
  expect(google.files.get('old-copy')!.bytes.toString()).not.toBe('not a real copy')
  expect(google.files.get('old-key')!.bytes.toString()).toBe('A'.repeat(43))
  await ctx.close()
})
