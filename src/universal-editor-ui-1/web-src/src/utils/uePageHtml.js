/*
 * <license header>
 */

/**
 * Resolves editorState.location plus connections into an https URL when possible.
 * @param {object} editorState
 * @returns {string|null}
 */
export function resolveFetchableDocumentUrl (editorState) {
  if (!editorState || typeof editorState.location !== 'string') {
    return null
  }
  const loc = editorState.location.trim()
  if (!loc) return null
  if (/^https?:\/\//i.test(loc)) {
    return loc
  }
  if (!loc.startsWith('/')) {
    return null
  }
  const conn = editorState.connections || {}
  for (const v of Object.values(conn)) {
    const s = String(v)
    const idx = s.indexOf('https://')
    if (idx < 0) continue
    const tail = s.slice(idx)
    const base = tail.split(/[\s"'<>]/)[0].replace(/\/$/, '')
    if (base) return base + loc
  }
  return null
}

/**
 * If Universal Editor exposes optional host methods returning HTML, try them.
 * @param {{ host: object }} guest
 * @returns {Promise<string|null>}
 */
async function tryOptionalHostHtmlMethods (guest) {
  const attempts = [
    () => guest.host.editor.getDocumentHtml(),
    () => guest.host.editor.getPageHtml(),
    () => guest.host.editor.getHtml(),
    () => guest.host.content.getSourceHtml(),
    () => guest.host.document.getHtml()
  ]
  for (const run of attempts) {
    try {
      const r = await run()
      if (typeof r === 'string' && r.length > 0) {
        return r
      }
    } catch {
      /* namespace or method not provided by this host version */
    }
  }
  return null
}

/**
 * Same-origin: read iframe documents under the parent window (often blocked by cross-origin).
 * @returns {string|null}
 */
export function tryReadIframeHtmlFromParentWindow () {
  try {
    if (!window.parent || window.parent === window) {
      return null
    }
    const iframes = window.parent.document.querySelectorAll('iframe')
    let best = null
    for (const iframe of iframes) {
      try {
        const doc = iframe.contentDocument
        if (doc && doc.documentElement) {
          const html = doc.documentElement.outerHTML
          if (html && html.length > (best ? best.length : 0)) {
            best = html
          }
        }
      } catch {
        /* cross-origin frame */
      }
    }
    return best
  } catch {
    return null
  }
}

const HTML_LIKE_KEYS = [
  'documentHtml',
  'pageHtml',
  'html',
  'source',
  'markup',
  'serialized',
  'serializedHtml',
  'body'
]

function htmlFromEditorStateObject (editorState) {
  if (!editorState || typeof editorState !== 'object') {
    return null
  }
  for (const key of HTML_LIKE_KEYS) {
    const val = editorState[key]
    if (typeof val === 'string' && val.includes('<') && val.length > 20) {
      return val
    }
  }
  return null
}

/**
 * Build Authorization header from Universal Editor shared context.
 * @param {{ get: (key: string) => unknown }} sharedContext
 * @returns {Record<string, string>}
 */
function authHeadersFromSharedContext (sharedContext) {
  const token = sharedContext.get('token')
  const authScheme = sharedContext.get('authScheme') || 'Bearer'
  if (!token) {
    return {}
  }
  const scheme = String(authScheme).toLowerCase()
  if (scheme === 'bearer' || scheme === 'oauth') {
    return { Authorization: `Bearer ${token}` }
  }
  return { Authorization: `${authScheme} ${token}` }
}

/**
 * Best-effort full HTML for the page open in Universal Editor.
 * Order: editorState HTML-like fields → optional host RPCs → GET resolved location → parent iframes.
 *
 * @param {{ host: object, sharedContext: { get: (key: string) => unknown } }} guest
 * @returns {Promise<string>}
 */
export async function getFullPageHtmlFromUniversalEditor (guest) {
  const editorState = await guest.host.editorState.get()

  const fromState = htmlFromEditorStateObject(editorState)
  if (fromState) {
    return fromState
  }

  const fromHost = await tryOptionalHostHtmlMethods(guest)
  if (fromHost) {
    return fromHost
  }

  const url = resolveFetchableDocumentUrl(editorState)
  if (url) {
    const headers = {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      ...authHeadersFromSharedContext(guest.sharedContext)
    }
    const res = await fetch(url, {
      method: 'GET',
      headers,
      credentials: 'include',
      mode: 'cors'
    })
    if (!res.ok) {
      throw new Error(`GET document failed (${res.status}): ${url}`)
    }
    return await res.text()
  }

  const fromParent = tryReadIframeHtmlFromParentWindow()
  if (fromParent) {
    return fromParent
  }

  const keys = editorState && typeof editorState === 'object'
    ? Object.keys(editorState).join(', ')
    : '(none)'
  throw new Error(
    `Could not read full page HTML. editorState had: ${keys}. ` +
      'location was not a fetchable https URL (and no same-origin preview iframe was readable). ' +
      'Ensure the page URL is absolute, or use an App Builder action to fetch the source with server credentials.'
  )
}
