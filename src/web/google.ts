/**
 * Signing in with Google and the copy in the person's Google Drive, for the browser
 * version. Arca asks only for its own hidden folder in Drive (drive.appdata): it cannot
 * see or touch anything else there.
 *
 * Sign-in is OAuth with PKCE in a popup that comes back to /oauth.html. The code is
 * exchanged by /api/google-token, which adds the client secret Google requires to hand out
 * a long-lived token; no financial data goes through it.
 */

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const DRIVE = 'https://www.googleapis.com/drive/v3/files'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'
const SCOPES = 'https://www.googleapis.com/auth/drive.appdata openid email'

/** Names of the two files in the app's Drive folder. */
export const COPY_FILE = 'arca.arcabackup'
export const KEY_FILE = 'arca.key'

export class GoogleError extends Error {
  constructor(
    readonly reason: 'cancelled' | 'denied' | 'expired' | 'offline' | 'failed',
    message: string,
  ) {
    super(message)
  }
}

const MESSAGES: Record<GoogleError['reason'], string> = {
  cancelled: 'Se ha cerrado la ventana de Google antes de terminar.',
  denied: 'Google no ha dado permiso. Vuelve a intentarlo y acepta el acceso a Google Drive.',
  expired: 'La conexión con Google ha caducado. Vuelve a conectar desde Ajustes.',
  offline: 'No hay conexión a internet. Arca lo intentará de nuevo más tarde.',
  failed: 'Google no ha respondido como se esperaba. Inténtalo de nuevo más tarde.',
}

const fail = (reason: GoogleError['reason']) => new GoogleError(reason, MESSAGES[reason])

async function request(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch {
    throw fail('offline')
  }
}

let clientId: Promise<string | null> | null = null

/** The site's Google client, or null when signing in with Google is not set up. */
export function googleClientId(): Promise<string | null> {
  clientId ??= request('/api/google-token')
    .then((r) => (r.ok ? (r.json() as Promise<{ clientId: string | null }>) : { clientId: null }))
    .then((b) => b.clientId)
    .catch(() => {
      clientId = null
      return null
    })
  return clientId
}

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

function randomText(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

interface TokenAnswer {
  access_token?: string
  expires_in?: number
  refresh_token?: string
  id_token?: string
  error?: string
}

async function tokenCall(body: object): Promise<TokenAnswer> {
  const res = await request('/api/google-token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const answer = (await res.json().catch(() => ({}))) as TokenAnswer
  if (answer.error === 'invalid_grant') throw fail('expired')
  if (!res.ok || !answer.access_token) throw fail('failed')
  return answer
}

/** The email inside Google's ID token (received straight from Google over TLS). */
function emailOf(idToken: string | undefined): string {
  try {
    const payload = idToken?.split('.')[1] ?? ''
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'))
    const email = (JSON.parse(json) as { email?: unknown }).email
    if (typeof email === 'string' && email.includes('@')) return email
  } catch {
    // Falls through to the error below.
  }
  throw fail('failed')
}

export interface GoogleSession {
  email: string
  refreshToken: string
  accessToken: string
}

/**
 * Opens Google's sign-in. Must be called straight from a click: the window is opened
 * before anything else so the browser does not block it.
 */
export async function signIn(): Promise<GoogleSession> {
  const popup = window.open('about:blank', 'arca-google', 'popup,width=480,height=640')
  if (!popup) throw fail('cancelled')
  try {
    const id = await googleClientId()
    if (!id) throw fail('failed')
    const verifier = randomText(48)
    const challenge = b64url(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
    )
    const state = randomText(16)
    const url = new URL(AUTH_URL)
    url.search = new URLSearchParams({
      client_id: id,
      redirect_uri: `${location.origin}/oauth.html`,
      response_type: 'code',
      scope: SCOPES,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
      access_type: 'offline',
      // Asking every time makes Google hand out a new long-lived token for this device.
      prompt: 'consent select_account',
    }).toString()
    popup.location.href = url.toString()

    const code = await waitForAnswer(popup, state)
    const answer = await tokenCall({ grant: 'code', code, verifier })
    if (!answer.refresh_token) throw fail('failed')
    return {
      email: emailOf(answer.id_token),
      refreshToken: answer.refresh_token,
      accessToken: answer.access_token!,
    }
  } finally {
    if (!popup.closed) popup.close()
  }
}

function waitForAnswer(popup: Window, state: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel('arca-oauth')
    const done = () => {
      channel.close()
      window.removeEventListener('message', onWindowMessage)
      clearInterval(watch)
    }
    const onAnswer = (data: unknown) => {
      const a = data as { type?: string; code?: string; state?: string; error?: string }
      if (a?.type !== 'arca-oauth' || a.state !== state) return
      done()
      if (a.code) resolve(a.code)
      else reject(fail(a.error === 'access_denied' ? 'denied' : 'failed'))
    }
    const onWindowMessage = (e: MessageEvent) => {
      if (e.origin === location.origin) onAnswer(e.data)
    }
    channel.onmessage = (e) => onAnswer(e.data)
    window.addEventListener('message', onWindowMessage)
    // Closing the window without finishing counts as cancelling.
    const watch = setInterval(() => {
      if (popup.closed) {
        setTimeout(() => {
          done()
          reject(fail('cancelled'))
        }, 500)
        clearInterval(watch)
      }
    }, 400)
  })
}

/** A new access token from the long-lived one; Google may also hand out a new one of those. */
export async function renew(
  refreshToken: string,
): Promise<{ accessToken: string; expiresIn: number; refreshToken?: string }> {
  const a = await tokenCall({ grant: 'refresh', refreshToken })
  return {
    accessToken: a.access_token!,
    expiresIn: a.expires_in ?? 3600,
    refreshToken: a.refresh_token,
  }
}

async function drive(token: string, url: string, init: RequestInit = {}): Promise<Response> {
  const res = await request(url, {
    ...init,
    headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` },
  })
  if (res.status === 401) throw fail('expired')
  if (!res.ok) throw fail('failed')
  return res
}

export interface DriveFile {
  id: string
  name: string
  modifiedTime: string
}

/** Arca's files in its hidden Drive folder. */
export async function listFiles(token: string): Promise<DriveFile[]> {
  const url = new URL(DRIVE)
  url.search = new URLSearchParams({
    spaces: 'appDataFolder',
    fields: 'files(id,name,modifiedTime)',
    pageSize: '100',
  }).toString()
  const body = (await (await drive(token, url.toString())).json()) as { files?: DriveFile[] }
  return body.files ?? []
}

export async function download(token: string, id: string): Promise<ArrayBuffer> {
  return (await drive(token, `${DRIVE}/${encodeURIComponent(id)}?alt=media`)).arrayBuffer()
}

/** Writes a file in the hidden folder, replacing the one with that name if there is one. */
export async function upload(
  token: string,
  name: string,
  bytes: Uint8Array<ArrayBuffer> | string,
  existing: DriveFile | undefined,
): Promise<void> {
  const content = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes
  if (existing) {
    await drive(token, `${UPLOAD}/${encodeURIComponent(existing.id)}?uploadType=media`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: content,
    })
    return
  }
  const boundary = `arca-${randomText(12)}`
  const metadata = JSON.stringify({ name, parents: ['appDataFolder'] })
  const head = new TextEncoder().encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
      `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`,
  )
  const tail = new TextEncoder().encode(`\r\n--${boundary}--`)
  const body = new Uint8Array(head.length + content.length + tail.length)
  body.set(head, 0)
  body.set(content, head.length)
  body.set(tail, head.length + content.length)
  await drive(token, `${UPLOAD}?uploadType=multipart`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  })
}
