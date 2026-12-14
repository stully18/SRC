import { createHash } from 'node:crypto'

const hashes = new Set()

// Inline scripts are allowed by hash. Every page shares one policy so a script
// swapped in by the menu is permitted no matter which page was loaded first.
export function register(text) {
  hashes.add(createHash('sha256').update(text).digest('base64'))
  return text
}

export const scriptTag = text => '<script type="module">' + text + '</script>'

export const policy = () => "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; connect-src 'self'; script-src "
  + [...hashes].map(hash => "'sha256-" + hash + "'").join(' ')

// Menu navigation: fetch the next page and replace only the content under the fixed header.
export const navScript = register(`const view = document.getElementById('view')
let request
const importing = () => document.querySelector('#dpr-preview')?.disabled
async function show(url, push) {
  if (importing()) {
    if (push && !window.confirm('A DPR preview or import is still running. Leave this page?')) return
    return location.assign(url)
  }
  request?.abort()
  const current = request = new AbortController()
  view.setAttribute('aria-busy', 'true')
  try {
    const response = await fetch(url, { credentials: 'same-origin', signal: current.signal })
    const next = new DOMParser().parseFromString(await response.text(), 'text/html')
    const content = next.getElementById('view')
    if (!content) return location.assign(url)
    view.replaceChildren(...document.importNode(content, true).childNodes)
    for (const old of view.querySelectorAll('script')) {
      const script = document.createElement('script')
      script.type = old.type
      script.textContent = old.textContent
      old.replaceWith(script)
    }
    document.title = next.title
    const path = new URL(url, location.href).pathname
    for (const link of document.querySelectorAll('header nav a')) {
      if (link.pathname === path) link.setAttribute('aria-current', 'page')
      else link.removeAttribute('aria-current')
    }
    if (push) history.pushState(null, '', url)
    window.scrollTo(0, 0)
    view.querySelector('h1')?.focus({ preventScroll: true })
  } catch (error) {
    if (error.name !== 'AbortError') location.assign(url)
  } finally {
    if (request === current) view.removeAttribute('aria-busy')
  }
}
document.addEventListener('click', event => {
  const link = event.target.closest?.('a[data-swap]')
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey
      || event.shiftKey || event.altKey || link.target || link.origin !== location.origin) return
  event.preventDefault()
  show(link.href, true)
})
addEventListener('popstate', () => show(location.href, false))`)
