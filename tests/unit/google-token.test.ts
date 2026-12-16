import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error The function is plain JavaScript for Vercel, without type declarations.
import handler from '../../api/google-token.mjs'

interface Reply {
  status: number
  headers: Record<string, string>
  body: Record<string, unknown>
}

async function call(req: {
  method: string
  body?: unknown
  headers?: Record<string, string>
}): Promise<Reply> {
  const reply: Reply = { status: 0, headers: {}, body: {} }
  const res = {
    set statusCode(v: number) {
      reply.status = v
    },
    setHeader: (k: string, v: string) => (reply.headers[k.toLowerCase()] = v),
    end: (text: string) => (reply.body = JSON.parse(text) as Record<string, unknown>),
  }
  await (handler as (req: unknown, res: unknown) => Promise<void>)(
    { ...req, headers: { host: 'arcaware.vercel.app', ...req.headers } },
    res,
  )
  return reply
}

describe('the Google token function', () => {
  const fetch = vi.fn()
  beforeEach(() => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'client-id')
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'client-secret')
    vi.stubGlobal('fetch', fetch)
    fetch.mockReset()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('tells the page which client to use, or that Google is not set up', async () => {
    expect((await call({ method: 'GET' })).body).toEqual({ clientId: 'client-id' })
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '')
    expect((await call({ method: 'GET' })).body).toEqual({ clientId: null })
    expect(
      (await call({ method: 'POST', body: { grant: 'refresh', refreshToken: 'x' } })).status,
    ).toBe(503)
  })

  it('adds the secret, fixes the return address and passes back only the tokens', async () => {
    fetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: 'a',
          refresh_token: 'r',
          expires_in: 3599,
          scope: 's',
          other: 1,
        }),
        { status: 200 },
      ),
    )
    const reply = await call({
      method: 'POST',
      headers: { origin: 'https://arcaware.vercel.app' },
      body: { grant: 'code', code: 'c', verifier: 'v'.repeat(64) },
    })
    expect(reply.status).toBe(200)
    expect(reply.headers['cache-control']).toBe('no-store')
    expect(reply.body).toEqual({ access_token: 'a', refresh_token: 'r', expires_in: 3599 })
    const [url, init] = fetch.mock.calls[0] as [string, { body: URLSearchParams }]
    expect(url).toBe('https://oauth2.googleapis.com/token')
    expect(Object.fromEntries(init.body)).toEqual({
      grant_type: 'authorization_code',
      code: 'c',
      code_verifier: 'v'.repeat(64),
      redirect_uri: 'https://arcaware.vercel.app/oauth.html',
      client_id: 'client-id',
      client_secret: 'client-secret',
    })
  })

  it('refuses other sites, other methods and malformed requests', async () => {
    const evil = await call({
      method: 'POST',
      headers: { origin: 'https://evil.example' },
      body: { grant: 'refresh', refreshToken: 'r' },
    })
    expect(evil.status).toBe(403)
    expect((await call({ method: 'DELETE' })).status).toBe(405)
    expect((await call({ method: 'POST', body: { grant: 'code', code: 'c' } })).status).toBe(400)
    expect((await call({ method: 'POST', body: 'not json' })).status).toBe(400)
    expect(fetch).not.toHaveBeenCalled()
  })
})
