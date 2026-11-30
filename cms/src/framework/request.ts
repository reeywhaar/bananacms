// Framework conventions (arbitrary choices for this demo):
// - Request RSC payloads from `/_rsc`, with the page's path and query in the
//   `x-rsc-url` header. A URL with the page's path in it gets blocked when the path
//   has a word an ad blocker looks for, like "advertising". Every page's payload
//   has the one URL, so none is ever cached (entry.rsc.tsx). A `_.rsc` suffix on
//   the page's URL, which `/_rsc` replaced, is still read, for a page whose scripts
//   loaded before.
// - Use `x-rsc-action` header to pass server action ID
// - Use `?__nojs` to render for a browser with JavaScript off
// - Serve the CMS admin under `/manage`, and uploaded files under `/d/`
const RSC_PATH = '/_rsc'
const HEADER_URL = 'x-rsc-url'
const LEGACY_URL_POSTFIX = '_.rsc'
const HEADER_ACTION_ID = 'x-rsc-action'
const NOJS_PARAM = '__nojs'
export const MANAGE_PATH = '/manage'

export function isManagePath(pathname: string): boolean {
  return pathname === MANAGE_PATH || pathname.startsWith(`${MANAGE_PATH}/`)
}

// an uploaded file, or an image variant (getAssetUrl.ts): not a page, so the
// browser loads it as it is
export function isAssetPath(pathname: string): boolean {
  return pathname.startsWith('/d/')
}

export function isNojs(url: URL): boolean {
  return url.searchParams.has(NOJS_PARAM)
}

// The same page in no-JS mode, as a URL of only its query, like ?__nojs, or
// ?a=1&__nojs for /page2?a=1. The browser takes the rest from the page, so the
// refresh stays on it, whatever its path is: a path like //example.org would
// otherwise read as another host.
export function toNojsUrl(url: URL): string {
  return `${url.search ? `${url.search}&` : '?'}${NOJS_PARAM}`
}

// Parsed request information used to route between RSC/SSR rendering and action handling.
// Created by parseRenderRequest() from incoming HTTP requests.
export type RenderRequest = {
  isRsc: boolean // true if request should return RSC payload (from /_rsc)
  isAction: boolean // true if this is a server action call (POST request)
  actionId?: string // server action ID from x-rsc-action header
  request: Request // normalized Request, for the page's URL rather than /_rsc
  url: URL // the page's URL, rather than /_rsc
}

export function createRscRenderRequest(
  urlString: string,
  action?: { id: string; body: BodyInit },
): Request {
  const url = new URL(urlString)
  // the URL parser has percent-encoded the path and query, as a header needs
  const headers = new Headers({ [HEADER_URL]: url.pathname + url.search })
  if (action) {
    headers.set(HEADER_ACTION_ID, action.id)
  }
  return new Request(new URL(RSC_PATH, url), {
    method: action ? 'POST' : 'GET',
    headers,
    body: action?.body,
  })
}

export function parseRenderRequest(request: Request): RenderRequest {
  const url = new URL(request.url)
  const isAction = request.method === 'POST'
  const pageUrl = rscPageUrl(request, url)
  if (pageUrl) {
    const actionId = request.headers.get(HEADER_ACTION_ID) || undefined
    if (request.method === 'POST' && !actionId) {
      throw new Error('Missing action id header for RSC action request')
    }
    return {
      isRsc: true,
      isAction,
      actionId,
      request: new Request(pageUrl, request),
      url: pageUrl,
    }
  } else {
    return {
      isRsc: false,
      isAction,
      request,
      url,
    }
  }
}

// The page an RSC request is for: the path and query in the x-rsc-url header of a
// request to /_rsc, or the URL of one with the old _.rsc suffix, without it.
// Undefined for any other request.
function rscPageUrl(request: Request, url: URL): URL | undefined {
  if (url.pathname === RSC_PATH) {
    const target = request.headers.get(HEADER_URL)
    if (!target?.startsWith('/')) throw new Error(`Missing ${HEADER_URL} header for RSC request`)
    // put on this URL rather than resolved against it, so a path like
    // //example.org stays a path on this host
    const pageUrl = new URL(url)
    const query = target.indexOf('?')
    pageUrl.pathname = query === -1 ? target : target.slice(0, query)
    pageUrl.search = query === -1 ? '' : target.slice(query)
    return pageUrl
  }
  if (url.pathname.endsWith(LEGACY_URL_POSTFIX)) {
    const pageUrl = new URL(url)
    pageUrl.pathname = url.pathname.slice(0, -LEGACY_URL_POSTFIX.length)
    return pageUrl
  }
  return undefined
}
