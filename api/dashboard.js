import { handleRequest } from '../server.mjs'
import { allowDashboard } from '../sign-in.mjs'

export default async function dashboard(request, response) {
  const url = new URL(request.url, 'https://localhost')
  const view = url.searchParams.get('_dashboard')
  const route = url.pathname === '/api/dashboard'
    ? ['history', 'pay-periods', 'employees', 'production', 'dpr'].includes(view) ? '/' + view : '/'
    : url.pathname
  url.searchParams.delete('_dashboard')
  const location = ['/', '/history', '/pay-periods', '/employees', '/production', '/dpr'].includes(route) ? route + url.search : '/'
  const access = await allowDashboard(request, response, location, { workbookUpload: route === '/dpr' })
  if (access) await handleRequest(request, response, route, access.form)
}
