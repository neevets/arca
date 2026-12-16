/**
 * Keeps the copy in Google Drive up to date without anyone thinking about it: a few
 * seconds after something changes, when the app goes to the background, and when it
 * opens. Only the latest copy is kept; each device that is connected writes over it.
 */
import { create } from 'zustand'
import type { CloudStatus } from '@shared/contracts/cloud'
import { call, errorMessage } from '@/lib/api'
import { useUi } from '@/lib/store'
import {
  COPY_FILE,
  GoogleError,
  KEY_FILE,
  download,
  googleClientId,
  listFiles,
  renew,
  signIn,
  upload,
  type GoogleSession,
} from './google'

interface CloudState {
  /** Signing in with Google is set up on this site. */
  available: boolean
  status: CloudStatus | null
  syncing: boolean
}

export const useCloud = create<CloudState>(() => ({
  available: false,
  status: null,
  syncing: false,
}))

/** Waits this long after a change, so a burst of edits makes one upload. */
const DEBOUNCE_MS = 8000

let access: { token: string; until: number } | null = null

function toBase64(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(text)
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const text = atob(b64)
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i)
  return out
}

async function accessToken(): Promise<string> {
  if (access && access.until > Date.now() + 60_000) return access.token
  const { refreshToken } = await call('cloud.refreshToken')
  const renewed = await renew(refreshToken)
  if (renewed.refreshToken && renewed.refreshToken !== refreshToken) {
    await call('cloud.setRefreshToken', { refreshToken: renewed.refreshToken })
  }
  access = { token: renewed.accessToken, until: Date.now() + renewed.expiresIn * 1000 }
  return access.token
}

export async function refreshStatus(): Promise<void> {
  try {
    useCloud.setState({ status: await call('cloud.status') })
  } catch {
    // Locked or not set up yet: nothing to show.
  }
}

let running: Promise<void> | null = null
let again = false

/** Uploads the current data now (or right after the upload already running). */
export function syncNow(): Promise<void> {
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    do {
      again = false
      await uploadOnce()
    } while (again)
  })().finally(() => {
    running = null
  })
  return running
}

async function uploadOnce(): Promise<void> {
  const status = useCloud.getState().status
  if (!status?.connected) return
  useCloud.setState({ syncing: true })
  try {
    const snap = await call('cloud.snapshot')
    const token = await accessToken()
    const files = await listFiles(token)
    const find = (name: string) => files.find((f) => f.name === name)
    // The key first: a copy without its key next to it could not be opened.
    await upload(token, KEY_FILE, snap.key, find(KEY_FILE))
    await upload(token, COPY_FILE, fromBase64(snap.file), find(COPY_FILE))
    useCloud.setState({ status: await call('cloud.recordSync', { error: null }) })
  } catch (err) {
    if (err instanceof GoogleError && err.reason === 'expired') access = null
    const message = errorMessage(err)
    try {
      useCloud.setState({ status: await call('cloud.recordSync', { error: message }) })
    } catch {
      // The data was locked meanwhile.
    }
  } finally {
    useCloud.setState({ syncing: false })
  }
}

let timer: ReturnType<typeof setTimeout> | undefined

function schedule() {
  clearTimeout(timer)
  timer = setTimeout(() => void syncNow(), DEBOUNCE_MS)
}

let started = false

/** Starts watching for changes. Called once the data is open. */
export async function startCloudSync(): Promise<void> {
  if (started) return
  started = true
  useCloud.setState({ available: (await googleClientId()) !== null })
  await refreshStatus()
  let revision = useUi.getState().revision
  useUi.subscribe((s) => {
    if (s.revision === revision) return
    revision = s.revision
    if (useCloud.getState().status?.connected) schedule()
  })
  // Leaving the app (switching apps on a phone, closing the tab) uploads what is pending.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
      void syncNow()
    }
  })
  window.addEventListener('online', () => {
    if (useCloud.getState().status?.lastError) void syncNow()
  })
  if (useCloud.getState().status?.connected) void syncNow()
}

export interface CloudCopy {
  modifiedTime: string
  /** Fetches and opens the copy; the key travels with it. */
  fetch(): Promise<{ file: string; key: string }>
}

/** The copy already in this Google account's Drive, if there is one. */
async function findCopy(token: string): Promise<CloudCopy | null> {
  const files = await listFiles(token)
  const copy = files.find((f) => f.name === COPY_FILE)
  const key = files.find((f) => f.name === KEY_FILE)
  if (!copy || !key) return null
  return {
    modifiedTime: copy.modifiedTime,
    fetch: async () => ({
      file: toBase64(new Uint8Array(await download(token, copy.id))),
      key: new TextDecoder().decode(await download(token, key.id)).trim(),
    }),
  }
}

export interface Connection {
  session: GoogleSession
  copy: CloudCopy | null
}

/** Signs in and looks for an existing copy, without changing anything yet. */
export async function signInAndLook(): Promise<Connection> {
  const session = await signIn()
  access = { token: session.accessToken, until: Date.now() + 50 * 60_000 }
  return { session, copy: await findCopy(session.accessToken) }
}

/** Keeps this device's data and makes it the copy in Drive (also the first time). */
export async function connectKeepingThisData(c: Connection): Promise<void> {
  const key = c.copy ? (await c.copy.fetch()).key : null
  useCloud.setState({
    status: await call('cloud.connect', {
      email: c.session.email,
      refreshToken: c.session.refreshToken,
      key,
    }),
  })
  await syncNow()
}

/** Replaces this device's data with the copy in Drive. */
export async function connectBringingCopy(c: Connection): Promise<void> {
  if (!c.copy) throw new Error('No hay ninguna copia en esta cuenta de Google.')
  const { file, key } = await c.copy.fetch()
  await call('cloud.connect', {
    email: c.session.email,
    refreshToken: c.session.refreshToken,
    key,
  })
  await call('cloud.restore', { file, key })
  useUi.getState().invalidate()
  useUi.getState().refreshSession()
  await refreshStatus()
}

export async function disconnect(): Promise<void> {
  access = null
  clearTimeout(timer)
  useCloud.setState({ status: await call('cloud.disconnect') })
}
