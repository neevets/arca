import { chromium, expect, test as base, type Browser, type Page } from '@playwright/test'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { OnboardingInput } from '../../src/shared/contracts/system'

export const ROOT = join(__dirname, '..', '..')

/**
 * Two ways to run the suite against the real Rust engine:
 * - Default: the `arca-e2e-bridge` binary serves `dist/` and answers `POST /rpc`; Chromium
 *   loads the page with a shim in place of Tauri's IPC. Runs on any OS.
 * - `ARCA_E2E_APP=<path to arca.exe>` (Windows): the real desktop build (with the `e2e`
 *   feature) driven through WebView2's DevTools protocol, with its CSP, capabilities and IPC.
 */
const DESKTOP_APP = process.env.ARCA_E2E_APP
const BRIDGE = join(
  ROOT,
  'target',
  'debug',
  process.platform === 'win32' ? 'arca-e2e-bridge.exe' : 'arca-e2e-bridge',
)

export interface Launched {
  win: Page
  errors: string[]
  /** Closes the app, like the user closing its window. */
  close(): Promise<void>
}

/** Stands in for `window.__TAURI_INTERNALS__` when the page is served by the bridge. */
function tauriShim() {
  const internals = {
    invoke: async (cmd: string, args: { channel: string; input: unknown }) => {
      if (cmd !== 'rpc') throw new Error(`Unknown command: ${cmd}`)
      const res = await fetch('/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: args.channel, input: args.input }),
      })
      return res.json()
    },
  }
  Object.defineProperty(globalThis, '__TAURI_INTERNALS__', { value: internals })
}

function waitForExit(proc: ChildProcess): Promise<void> {
  if (proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve()
  return new Promise((resolve) => proc.once('exit', () => resolve()))
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

function watchErrors(win: Page): string[] {
  const errors: string[] = []
  win.on('pageerror', (e) => errors.push(e.message))
  win.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  return errors
}

async function launchBridge(dataDir: string): Promise<Launched> {
  const proc = spawn(BRIDGE, [join(ROOT, 'dist')], {
    env: { ...process.env, ARCA_USER_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const url = await new Promise<string>((resolve, reject) => {
    proc.once('error', reject)
    proc.once('exit', (code) => reject(new Error(`bridge exited with code ${code}`)))
    createInterface({ input: proc.stdout! }).on('line', (line) => {
      const match = /listening on (http\S+)/.exec(line)
      if (match) resolve(match[1]!)
    })
  })
  const browser = await chromium.launch()
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  await context.addInitScript(tauriShim)
  const win = await context.newPage()
  const errors = watchErrors(win)
  await win.goto(url)
  return {
    win,
    errors,
    close: async () => {
      await browser.close()
      proc.kill()
      await waitForExit(proc)
    },
  }
}

async function launchDesktop(app: string, dataDir: string): Promise<Launched> {
  const port = await freePort()
  // The `e2e` build opens WebView2's DevTools port and keeps its browser profile in the data folder.
  const proc = spawn(app, [], {
    env: { ...process.env, ARCA_USER_DATA_DIR: dataDir, ARCA_E2E_CDP_PORT: String(port) },
    stdio: 'ignore',
  })
  const stop = async () => {
    if (proc.exitCode !== null) return
    // WebView2 runs in child processes that outlive the app and keep its profile open, so the
    // whole tree goes on Windows.
    if (process.platform === 'win32' && proc.pid !== undefined) {
      spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
    } else {
      proc.kill()
    }
    await waitForExit(proc)
  }
  let browser: Browser | undefined
  for (let attempt = 0; attempt < 60 && !browser && proc.exitCode === null; attempt++) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
    } catch {
      await new Promise((r) => setTimeout(r, 500))
    }
  }
  if (!browser) {
    const exited = proc.exitCode
    await stop()
    throw new Error(
      exited === null
        ? 'The desktop app did not open its DevTools port'
        : `The desktop app exited with code ${exited} before opening its DevTools port`,
    )
  }
  const context = browser.contexts()[0]!
  const win = context.pages()[0] ?? (await context.waitForEvent('page'))
  const errors = watchErrors(win)
  await win.waitForLoadState('domcontentloaded')
  return {
    win,
    errors,
    close: async () => {
      await browser.close().catch(() => undefined)
      await stop()
    },
  }
}

/** Starts the app on an isolated data folder. */
export function launch(dataDir: string): Promise<Launched> {
  return DESKTOP_APP ? launchDesktop(DESKTOP_APP, dataDir) : launchBridge(dataDir)
}

/**
 * Answers the next native open/save dialogs with fixed paths (read by the engine's `e2e`
 * feature from the data folder). The folder picker uses `open` too. `update` pretends that
 * version was published, so a check finds it and installing it writes `e2e-update-installed`.
 */
export async function stubDialogs(
  dataDir: string,
  paths: { open?: string; save?: string; update?: string },
) {
  writeFileSync(join(dataDir, 'e2e-dialogs.json'), JSON.stringify(paths))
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

type Internals = {
  __TAURI_INTERNALS__: { invoke(cmd: string, args: unknown): Promise<{ ok: boolean }> }
}

/** Completes the onboarding through the engine (skipping the UI) and reloads. */
export async function setup(win: Page, input: OnboardingInput = BASIC_SETUP) {
  await win.waitForFunction(() => '__TAURI_INTERNALS__' in globalThis)
  const res = await win.evaluate(
    (i) =>
      (globalThis as unknown as Internals).__TAURI_INTERNALS__.invoke('rpc', {
        channel: 'onboarding.complete',
        input: i,
      }),
    input,
  )
  expect(res.ok).toBe(true)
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
    // Best effort: a file still held by a closing process must not fail the test.
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
    } catch (error) {
      console.warn(`Could not remove ${dir}: ${String(error)}`)
    }
  },
  ctx: async ({ dataDir }, use) => {
    const launched = await launch(dataDir)
    await use(launched)
    await launched.close().catch(() => undefined)
    // No JavaScript or console errors during the test.
    expect(launched.errors).toEqual([])
  },
})

export { expect }

/** Money as the app shows it (with a non-breaking space before €). */
export function eur(text: string): RegExp {
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s'))
}
