import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { theme } from './theme.mjs'

const cookieName = 'src_session'
const sessionSeconds = 8 * 60 * 60
const hash = value => createHash('sha256').update(value).digest()
const sign = (expires, password) => createHmac('sha256', password).update('src-session:' + expires).digest('hex')

function hasSession(request, password) {
  const cookie = (request.headers.cookie ?? '').split(';').map(value => value.trim())
    .find(value => value.startsWith(cookieName + '='))
  const match = /^(\d{10})\.([a-f0-9]{64})$/.exec(cookie?.slice(cookieName.length + 1) ?? '')
  if (!match) return false
  const [, expires, signature] = match
  return Number(expires) > Math.floor(Date.now() / 1000)
    && timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(sign(expires, password), 'hex'))
}

async function readForm(request, limit) {
  const type = request.headers['content-type']?.split(';')[0]
  if (type !== 'application/x-www-form-urlencoded') return new URLSearchParams()
  if (request.body && typeof request.body === 'object' && !Buffer.isBuffer(request.body)) {
    const form = new URLSearchParams(Object.entries(request.body).filter(([, value]) => typeof value === 'string'))
    return form.toString().length <= limit ? form : new URLSearchParams()
  }
  const chunks = []
  let length = 0
  for await (const chunk of request.body === undefined ? request : [Buffer.from(request.body)]) {
    length += chunk.length
    if (length > limit) return new URLSearchParams()
    chunks.push(chunk)
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
}

function renderSignIn(response, invalid) {
  response.writeHead(invalid ? 401 : 200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff'
  }).end(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>SRC · Sign in</title>
<style>${theme}
  body { min-height: 100vh; min-height: 100dvh; margin: 0; padding: 1.25rem; display: grid; place-items: center; background: radial-gradient(ellipse at top, var(--accent-wash), transparent 65%) }
  main { width: min(100%, 25rem); padding: clamp(1.5rem, 6vw, 2.5rem); border: 1px solid var(--line); border-top: .28rem solid var(--accent); border-radius: var(--radius); background: var(--surface); box-shadow: var(--shadow) }
  h1 { margin: 0; font-size: 2.65rem; letter-spacing: -.06em; color: var(--accent) }
  h2 { font-size: 1.125rem; margin: .4rem 0 1.35rem }
  form { display: grid; gap: 1rem }
  label { display: grid; gap: .35rem; font-size: .9rem; font-weight: 650 }
  input, button { min-width: 0; min-height: 2.8rem; padding: .65rem .75rem; font-size: 1rem }
  button { font-weight: 650 }
  [role="alert"] { margin: 0 0 1rem; color: var(--accent-dark) }
  @media (prefers-reduced-motion: no-preference) {
    main { animation: enter 220ms ease-out both }
    @keyframes enter { from { opacity: 0; transform: translateY(8px) } }
  }
</style></head><body><main><h1>SRC</h1><h2>Sign in</h2>
${invalid ? '<p role="alert">Incorrect username or password.</p>' : ''}
<form method="post">
<label>Username<input name="username" autocomplete="username" required maxlength="128"></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required maxlength="1024"></label>
<button type="submit">Sign in</button>
</form></main></body></html>`)
}

export async function allowDashboard(request, response, location, { workbookUpload = false } = {}) {
  const password = process.env.DASHBOARD_PASSWORD
  const secure = Boolean(process.env.VERCEL)
  response.setHeader('Cache-Control', 'private, no-store')
  response.setHeader('X-Robots-Tag', 'noindex, nofollow')
  if (!password) {
    response.writeHead(503).end('Dashboard access has not been configured.')
    return false
  }
  if (request.method === 'POST') {
    if (request.headers.origin !== (secure ? 'https://' : 'http://') + request.headers.host
        || request.headers['sec-fetch-site'] === 'cross-site') {
      response.writeHead(403).end()
      return false
    }
    const form = await readForm(request, workbookUpload && hasSession(request, password) ? 2_800_000 : 4096)
    const attributes = '; Path=/; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : '')
    if (form.get('action') === 'sign-out') {
      response.writeHead(303, { Location: '/', 'Set-Cookie': cookieName + '=; Max-Age=0' + attributes }).end()
      return false
    }
    if (form.get('username') === 'src' && timingSafeEqual(hash(form.get('password') ?? ''), hash(password))) {
      const expires = Math.floor(Date.now() / 1000) + sessionSeconds
      const cookie = cookieName + '=' + expires + '.' + sign(expires, password)
      response.writeHead(303, { Location: location, 'Set-Cookie': cookie + '; Max-Age=' + sessionSeconds + attributes }).end()
      return false
    }
    if (!form.has('password') && hasSession(request, password)) return { form }
    renderSignIn(response, true)
    return false
  }
  if (hasSession(request, password)) return { form: null }
  renderSignIn(response, false)
  return false
}
