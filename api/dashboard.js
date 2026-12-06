import { createHash, timingSafeEqual } from 'node:crypto'
import { handleRequest } from '../server.mjs'

const hash = value => createHash('sha256').update(value).digest()

export default async function dashboard(request, response) {
  const { DASHBOARD_PASSWORD } = process.env
  response.setHeader('Cache-Control', 'private, no-store')
  response.setHeader('X-Robots-Tag', 'noindex, nofollow')
  if (!DASHBOARD_PASSWORD) {
    response.statusCode = 503
    response.end('Dashboard access has not been configured.')
    return
  }

  const authorization = request.headers.authorization ?? ''
  const credentials = /^Basic (\S+)$/i.exec(authorization)?.[1] ?? ''
  const supplied = Buffer.from(credentials, 'base64')
  if (!timingSafeEqual(hash(supplied), hash('src:' + DASHBOARD_PASSWORD))) {
    response.setHeader('WWW-Authenticate', 'Basic realm="SRC Shift Board", charset="UTF-8"')
    response.statusCode = 401
    response.end('Sign in to view the dashboard.')
    return
  }

  const url = new URL(request.url, 'https://localhost')
  const view = url.searchParams.get('_dashboard')
  const route = url.pathname === '/api/dashboard'
    ? view === 'history' ? '/history' : view === 'pay-periods' ? '/pay-periods' : '/'
    : url.pathname
  await handleRequest(request, response, route)
}
