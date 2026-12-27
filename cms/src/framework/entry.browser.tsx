import {
  createFromReadableStream,
  createFromFetch,
  setServerCallback,
  createTemporaryReferenceSet,
  encodeReply,
} from '@vitejs/plugin-rsc/browser'
import React from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { rscStream } from 'rsc-html-stream/client'
import type { ActionPayload, RscPayload } from './entry.rsc.tsx'
import {
  DefaultGlobalError,
  ErrorBoundary,
  type ErrorComponent,
  type ErrorPageProps,
} from './error_boundary.tsx'
import { NavigationContext, RouterContext, type Router } from './navigation.ts'
import { createRscRenderRequest, isAssetPath, isManagePath } from './request.ts'

async function main() {
  // stash `setPayload` and `startTransition` to trigger re-rendering
  // from outside of `BrowserRoot` component (e.g. server function call, navigation, hmr)
  let setPayload: (v: RscPayload) => void
  let startTransition: React.TransitionStartFunction
  // shows an error fetching a page in place of the page (BrowserRoot)
  let showError: (error: unknown) => void
  // gives the page on screen a shallow navigation's URL (BrowserRoot)
  let showUrl: (url: URL) => void

  // deserialize RSC stream back to React VDOM for CSR
  const initialPayload = await createFromReadableStream<RscPayload>(
    // initial RSC stream is injected in SSR stream as <script>...FLIGHT_DATA...</script>
    rscStream,
  )

  // Where the page back or forward brings back was scrolled to, from its history
  // entry, for BrowserRoot to return to once it's on screen; on a reload, the
  // page's own
  let restoreScroll: Scroll | undefined = history.state?.scroll
  // set by a shallow navigation, for BrowserRoot to leave the page as it's scrolled
  let keepScroll = false

  // what useRouter() returns
  const router: Router = {
    push: (href, options) => navigate(href, 'push', options?.shallow ? showUrl : undefined),
    replace: (href, options) => navigate(href, 'replace', options?.shallow ? showUrl : undefined),
    refresh: () => fetchRscPayload(),
    back: () => history.back(),
  }

  // browser root component to (re-)render RSC payload as state
  function BrowserRoot() {
    const [payload, setPayload_] = React.useState(initialPayload)
    // An error reading the page fetched, like an answer that isn't one, shows
    // global-error.tsx as an error a page throws does. Thrown in the transition that
    // fetched, it would reach the root, which leaves the document blank. The next
    // page to arrive replaces it. A request that gets no answer loads the page
    // instead (fetchRscPayload).
    const [failure, setFailure] = React.useState<Error | null>(null)
    const [isPending, startTransition_] = React.useTransition()
    const shownPathname = React.useRef(payload.pathname)

    // A page with a new path starts at its top, or at the element its URL's hash
    // names, and one that back or forward brings back where it was left. The
    // same page, refreshed, stays as it's scrolled, and so does one a shallow
    // navigation gives another URL.
    React.useLayoutEffect(() => {
      const restore = restoreScroll
      restoreScroll = undefined
      const keep = keepScroll
      keepScroll = false
      if (restore) window.scrollTo(restore.x, restore.y)
      else if (!keep && payload.pathname !== shownPathname.current) scrollToHashOrTop()
      shownPathname.current = payload.pathname
    }, [payload])

    React.useEffect(() => {
      setPayload = (v) =>
        startTransition_(() => {
          setFailure(null)
          setPayload_(v)
        })
      showError = (error) => setFailure(error instanceof Error ? error : new Error(String(error)))
      showUrl = (url) => {
        keepScroll = true
        startTransition_(() =>
          setPayload_((payload) => ({ ...payload, pathname: url.pathname, search: url.search })),
        )
      }
      startTransition = startTransition_
    }, [setPayload_, startTransition_])

    // re-fetch/render on client side navigation
    React.useEffect(() => {
      return listenNavigation((scroll) => {
        restoreScroll = scroll
        fetchRscPayload()
      })
    }, [])

    // client components read these through the hooks in navigation.ts
    return (
      <RouterContext value={router}>
        <NavigationContext
          value={{ isPending, pathname: payload.pathname, search: payload.search }}
        >
          {failure ? (
            <GlobalError
              error={failure}
              reset={() => setFailure(null)}
              unstable_retry={() => router.refresh()}
            />
          ) : (
            <ErrorBoundary errorComponent={GlobalError}>{payload.root}</ErrorBoundary>
          )}
        </NavigationContext>
      </RouterContext>
    )
  }

  // the latest request for a page updates the page, so the newest navigation
  // wins over a slow earlier response
  let latestRequestId = 0
  // the root layout of the page on screen
  let rootLayout = initialPayload.rootLayout

  // re-fetch RSC and trigger re-rendering.
  // the fetch runs inside the transition, so `isPending` also covers the round trip.
  function fetchRscPayload() {
    const requestId = ++latestRequestId
    startTransition(async () => {
      let response: Response
      try {
        response = await fetch(createRscRenderRequest(window.location.href))
      } catch {
        // The request got no answer: the network failed, or something in the browser
        // blocked it. The URL, already in the address bar, loads as a page instead,
        // which a blocker lets through.
        if (requestId === latestRequestId) location.reload()
        return
      }
      try {
        const payload = await createFromFetch<RscPayload>(Promise.resolve(response))
        if (requestId !== latestRequestId) return
        // middleware redirected this navigation, so it goes on to the target instead
        if (payload.redirect) navigate(payload.redirect, 'replace')
        // the URL, already in the address bar, isn't a page, or its page has another
        // root layout
        else if (payload.document || payload.rootLayout !== rootLayout) location.reload()
        else setPayload(payload)
      } catch (error) {
        if (requestId === latestRequestId) showError(error)
      }
    })
  }

  // Register a handler which will be internally called by React on server function
  // request after hydration. The answer is what the action returned or threw, and
  // the page stays as it is: a client that wants it again calls router.refresh().
  // An action isn't a request for a page, so it leaves latestRequestId alone, and a
  // page loading as it runs still shows; its redirect() navigates only when no
  // other navigation has begun since it was called.
  setServerCallback(async (id, args) => {
    const pageRequestAtCall = latestRequestId
    const temporaryReferences = createTemporaryReferenceSet()
    const renderRequest = createRscRenderRequest(window.location.href, {
      id,
      body: await encodeReply(args, { temporaryReferences }),
    })
    const payload = await createFromFetch<ActionPayload>(fetch(renderRequest), {
      temporaryReferences,
    })
    // the action called redirect(): its page comes from the target's own request
    if (payload.redirect && pageRequestAtCall === latestRequestId)
      navigate(payload.redirect, 'push')
    const { ok, data } = payload.returnValue ?? { ok: true, data: undefined }
    if (!ok) throw data
    return data
  })

  // hydration
  const browserRoot = (
    <React.StrictMode>
      <BrowserRoot />
    </React.StrictMode>
  )
  if ('__NO_HYDRATE' in globalThis) {
    createRoot(document).render(browserRoot)
  } else {
    hydrateRoot(document, browserRoot, {
      formState: initialPayload.formState,
    })
  }

  // implement server HMR by triggering re-fetch/render of RSC upon server code change
  if (import.meta.hot) {
    import.meta.hot.on('rsc:update', () => {
      fetchRscPayload()
    })
  }
}

// the site's src/app/global-error.tsx, loaded once an error reaches it
const loadSiteGlobalError = Object.values(
  import.meta.glob<{ default: ErrorComponent }>('/src/app/global-error.tsx'),
)[0]
const SiteGlobalError = loadSiteGlobalError && React.lazy(loadSiteGlobalError)

// In place of the whole document, for an error no error.tsx catches: the site's
// global-error.tsx on its pages, and a plain page for /manage or a site without one.
function GlobalError(props: ErrorPageProps) {
  if (!SiteGlobalError || isManagePath(location.pathname)) return <DefaultGlobalError {...props} />
  return (
    <React.Suspense
      fallback={
        <html>
          <body />
        </html>
      }
    >
      <SiteGlobalError {...props} />
    </React.Suspense>
  )
}

// set while a shallow navigation changes the URL, for the history methods
// listenNavigation patches not to fetch its page
let shallowNavigation = false

// Navigates within the app the page is in (the site, or /manage) through the
// history methods listenNavigation patches, and to anywhere else with a full page
// load, since the apps have their own layouts and styles; to an uploaded file too,
// which isn't a page. A shallow navigation within the app only changes the URL,
// keeping a replaced entry's saved scroll, and gives it to the page on screen
// (`showUrl`).
function navigate(href: string, mode: 'push' | 'replace', showUrl?: (url: URL) => void) {
  const url = new URL(href, location.href)
  if (
    url.origin !== location.origin ||
    isAssetPath(url.pathname) ||
    isManagePath(url.pathname) !== isManagePath(location.pathname)
  ) {
    if (mode === 'push') location.assign(url)
    else location.replace(url)
  } else if (showUrl) {
    shallowNavigation = true
    try {
      if (mode === 'push') history.pushState(null, '', url)
      else history.replaceState(history.state, '', url)
    } finally {
      shallowNavigation = false
    }
    showUrl(url)
  } else if (mode === 'push') {
    history.pushState(null, '', url)
  } else {
    history.replaceState(null, '', url)
  }
}

type Scroll = { x: number; y: number }

// the element the URL's hash names, or else the top of the page
function scrollToHashOrTop() {
  const id = decodeURIComponent(location.hash.slice(1))
  const target = id ? document.getElementById(id) : null
  if (target) target.scrollIntoView()
  else window.scrollTo(0, 0)
}

// A little helper to set up events interception for client side navigation. Back
// and forward call onNavigation with where their page was scrolled to: each
// history entry keeps that in its state, saved as a page is left.
function listenNavigation(onNavigation: (scroll?: Scroll) => void) {
  // the browser would scroll right away, over the page being left
  history.scrollRestoration = 'manual'

  const oldPushState = window.history.pushState
  const oldReplaceState = window.history.replaceState
  const saveScroll = () =>
    oldReplaceState.call(history, { ...history.state, scroll: { x: scrollX, y: scrollY } }, '')
  const onPopState = () => onNavigation(history.state?.scroll)
  window.addEventListener('popstate', onPopState)
  // for a reload, and a return from another site
  window.addEventListener('pagehide', saveScroll)

  window.history.pushState = function (...args) {
    saveScroll()
    const res = oldPushState.apply(this, args)
    if (!shallowNavigation) onNavigation()
    return res
  }

  window.history.replaceState = function (...args) {
    const res = oldReplaceState.apply(this, args)
    if (!shallowNavigation) onNavigation()
    return res
  }

  function onClick(e: MouseEvent) {
    let link = (e.target as Element).closest('a')
    if (
      link &&
      link instanceof HTMLAnchorElement &&
      link.href &&
      (!link.target || link.target === '_self') &&
      link.origin === location.origin &&
      !link.hasAttribute('download') &&
      e.button === 0 && // left clicks only
      !e.metaKey && // open in new tab (mac)
      !e.ctrlKey && // open in new tab (windows)
      !e.altKey && // download
      !e.shiftKey &&
      !e.defaultPrevented &&
      // the site and /manage are separate apps (own layout and styles): switch with a full load
      isManagePath(link.pathname) === isManagePath(location.pathname) &&
      // an uploaded file, like a PDF, isn't a page
      !isAssetPath(link.pathname) &&
      // a link to a part of this page is the browser's to follow
      !(link.hash && link.pathname === location.pathname && link.search === location.search)
    ) {
      e.preventDefault()
      history.pushState(null, '', link.href)
    }
  }
  document.addEventListener('click', onClick)

  return () => {
    document.removeEventListener('click', onClick)
    window.removeEventListener('popstate', onPopState)
    window.removeEventListener('pagehide', saveScroll)
    window.history.pushState = oldPushState
    window.history.replaceState = oldReplaceState
  }
}

main()
