import { handleRequest } from '../server.mjs'
import { allowDashboard } from '../sign-in.mjs'

export default async function dashboard(request, response) {
  const url = new URL(request.url, 'https://localhost')
  const view = url.searchParams.get('_dashboard')
  const route = url.pathname === '/api/dashboard'
    ? ['history', 'pay-periods', 'employees'].includes(view) ? '/' + view : '/'
    : url.pathname
  url.searchParams.delete('_dashboard')
  const location = ['/', '/history', '/pay-periods', '/employees'].includes(route) ? route + url.search : '/'
  if (await allowDashboard(request, response, process.env.DASHBOARD_PASSWORD, { location })) {
    await handleRequest(request, response, route, true)
  }
}
