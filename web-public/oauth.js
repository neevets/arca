// Google sends the person back here after signing in. This page hands the answer to the
// Arca tab that asked (same origin only) and closes; the code is useless without the
// verifier that only that tab holds.
const params = new URLSearchParams(location.search)
const answer = {
  type: 'arca-oauth',
  code: params.get('code'),
  state: params.get('state'),
  error: params.get('error'),
}
const channel = new BroadcastChannel('arca-oauth')
channel.postMessage(answer)
if (window.opener) window.opener.postMessage(answer, location.origin)
history.replaceState(null, '', '/oauth.html')
setTimeout(() => window.close(), 50)
