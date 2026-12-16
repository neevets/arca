import {
  _electron as electron,
  expect,
  test as base,
  type ElectronApplication,
  type Page,
} from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OnboardingInput } from '../../src/shared/contracts/system'

export const ROOT = join(__dirname, '..', '..')

export interface Launched {
  app: ElectronApplication
  win: Page
  errors: string[]
}

/** Arranca la app compilada con una carpeta de datos aislada. */
export async function launch(dataDir: string): Promise<Launched> {
  const env = { ...process.env, ARCA_USER_DATA_DIR: dataDir, NODE_OPTIONS: '' } as Record<
    string,
    string
  >
  // En contenedores de CI que se ejecutan como root Chromium no admite su sandbox.
  if (process.getuid?.() === 0 || process.env.ARCA_E2E_NO_SANDBOX === '1')
    env.ARCA_E2E_NO_SANDBOX = '1'
  const app = await electron.launch({ args: [ROOT], env })
  const win = await app.firstWindow()
  const errors: string[] = []
  win.on('pageerror', (e) => errors.push(e.message))
  win.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await win.setViewportSize({ width: 1280, height: 860 })
  return { app, win, errors }
}

/** Sustituye los diálogos nativos de abrir/guardar por rutas fijas. */
export async function stubDialogs(
  app: ElectronApplication,
  paths: { open?: string; save?: string },
) {
  await app.evaluate(({ dialog }, p) => {
    if (p.open)
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [p.open!],
      })) as typeof dialog.showOpenDialog
    if (p.save)
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: p.save!,
      })) as typeof dialog.showSaveDialog
  }, paths)
}

export const BASIC_SETUP: OnboardingInput = {
  userName: 'Carmen',
  currency: 'EUR',
  accounts: [
    { name: 'Banco', type: 'checking', balanceCents: 200_000 },
    { name: 'Efectivo', type: 'cash', balanceCents: 10_000 },
  ],
  income: null,
  essentialExpenses: [{ categoryKey: 'food', amountCents: 30_000 }],
  savingsGoal: null,
  emergencyFund: { targetMonths: 6, currentCents: 0 },
  backup: { enable: false, password: null },
}

/** Lo que el preload expone en la página (este fichero se compila sin tipos del DOM). */
type PageGlobals = { arca: Record<string, (input: unknown) => Promise<{ ok: boolean }>> }

/** Completa el asistente por IPC (sin pasar por la interfaz) y recarga. */
export async function setup(win: Page, input: OnboardingInput = BASIC_SETUP) {
  await win.waitForFunction(() => 'arca' in globalThis)
  const res = await win.evaluate(
    (i) => (globalThis as unknown as PageGlobals).arca['onboarding.complete']?.(i),
    input,
  )
  expect(res?.ok).toBe(true)
  await win.reload()
  await expect(win.getByText('Disponible para gastar')).toBeVisible()
}

export function nav(win: Page, label: string) {
  return win.getByRole('navigation').getByRole('button', { name: label, exact: true }).click()
}

export const test = base.extend<{ dataDir: string; ctx: Launched }>({
  // eslint-disable-next-line no-empty-pattern
  dataDir: async ({}, use) => {
    const dir = mkdtempSync(join(tmpdir(), 'arca-e2e-'))
    await use(dir)
    rmSync(dir, { recursive: true, force: true })
  },
  ctx: async ({ dataDir }, use) => {
    const launched = await launch(dataDir)
    await use(launched)
    await launched.app.close().catch(() => undefined)
    // Ningún error de JavaScript ni de consola durante la prueba.
    expect(launched.errors).toEqual([])
  },
})

export { expect }

/** Texto de dinero tal como lo muestra la app (con espacio duro antes de €). */
export function eur(text: string): RegExp {
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s'))
}
