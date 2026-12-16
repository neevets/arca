// Exchanges Google sign-in codes and renews access for the browser version of Arca.
//
// Google only gives a long-lived ("refresh") token to a client that proves itself with a
// secret, and a secret cannot live in a web page, so this small function adds it. It sees
// sign-in codes and tokens, never any financial data: the copy goes from the browser
// straight to the person's own Google Drive, already encrypted.
//
// Environment: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (an OAuth client of type
// "Web application" whose redirect URI is https://<this site>/oauth.html).

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const PASSED_BACK = ['access_token', 'expires_in', 'refresh_token', 'id_token', 'error']

function send(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

function sameSite(req) {
  const origin = req.headers.origin
  if (!origin) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

const isText = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max

export default async function handler(req, res) {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (req.method === 'GET') {
    // Tells the page whether signing in with Google is set up, and with which client.
    return send(res, 200, { clientId: clientId && clientSecret ? clientId : null })
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' })
  if (!clientId || !clientSecret) return send(res, 503, { error: 'not_configured' })
  if (!sameSite(req)) return send(res, 403, { error: 'forbidden_origin' })

  let body = req.body
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body)
    } catch {
      body = null
    }
  }
  const proto = req.headers['x-forwarded-proto'] ?? 'https'
  const redirectUri = `${proto}://${req.headers.host}/oauth.html`
  let grant
  if (body?.grant === 'code' && isText(body.code, 2048) && isText(body.verifier, 128)) {
    grant = {
      grant_type: 'authorization_code',
      code: body.code,
      code_verifier: body.verifier,
      redirect_uri: redirectUri,
    }
  } else if (body?.grant === 'refresh' && isText(body.refreshToken, 2048)) {
    grant = { grant_type: 'refresh_token', refresh_token: body.refreshToken }
  } else {
    return send(res, 400, { error: 'invalid_request' })
  }

  const google = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...grant, client_id: clientId, client_secret: clientSecret }),
  })
  const answer = await google.json().catch(() => ({ error: 'bad_response' }))
  send(
    res,
    google.status,
    Object.fromEntries(Object.entries(answer).filter(([k]) => PASSED_BACK.includes(k))),
  )
}
