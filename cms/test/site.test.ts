import { mkdtempSync, rmSync, utimesSync } from 'node:fs'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { logLines, siteCli, submitForm } from './cli.ts'

// End-to-end tests of the framework on the site in cms/test/site, whose routes are
// made to reach its corners, served by `bananacms dev`.

const { startServer } = siteCli(fileURLToPath(new URL('site', import.meta.url)))
const dataPath = mkdtempSync(join(tmpdir(), 'bananacms-site-'))
let server: Awaited<ReturnType<typeof startServer>>
const request = (path: string, init: RequestInit = {}) =>
  fetch(server.url + path, { redirect: 'manual', ...init })
// the RSC payload of the page at `path`, asked for as the browser does on
// client-side navigation
const rsc = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
  request('/_rsc', { ...init, headers: { 'x-rsc-url': path, ...init.headers } })

beforeAll(async () => {
  server = await startServer('dev', dataPath, { ALLOWED_HOSTS: 'corben.local, .example.test' })
})

afterAll(() => {
  server?.stop()
  rmSync(dataPath, { recursive: true, force: true })
})

describe('metadata', () => {
  const titleOf = async (path: string) =>
    /<title>([^<]*)<\/title>/.exec(await (await request(path)).text())?.[1]

  it('puts a title through the templates of the layouts above its folder', async () => {
    expect(await titleOf('/')).toBe('Home')
    expect(await titleOf('/posts/1')).toBe('Post 1 | Fixture')
    expect(await titleOf('/blog')).toBe('Index | Fixture')
    expect(await titleOf('/blog/hello')).toBe('hello | Blog | Fixture')
  })

  it("gives generateMetadata() the page's params, and the metadata above as its parent", async () => {
    expect(await (await request('/blog/hello')).text()).toContain(
      '<meta name="description" content="Root and hello"/>',
    )
  })

  it('renders the not-found page with its own metadata and a 404, for a notFound() from generateMetadata() or the page', async () => {
    for (const path of ['/posts/missing', '/posts/gone', '/nope']) {
      const response = await request(path)
      expect(response.status, path).toBe(404)
      const html = await response.text()
      expect(html, path).toContain('Nothing here')
      expect(html, path).toContain('<title>Not found | Fixture</title>')
      expect(html, path).toContain('<meta name="robots" content="noindex"/>')
      expect(html, path).not.toContain('Post ')
    }
    // metadata resolves before rendering, so client-side navigation gets the 404 too
    expect((await rsc('/posts/missing')).status).toBe(404)
  })

  it('redirects for a redirect() from generateMetadata(), client-side navigation included', async () => {
    const response = await request('/posts/old')
    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('/posts/new')
    const payload = await rsc('/posts/old')
    expect(payload.headers.get('content-type')).toContain('text/x-component')
    expect(payload.headers.get('cache-control')).toBe('no-store')
    expect(await payload.text()).toContain('/posts/new')
  })

  it('answers a form posted to a page that redirects with a 303, so the browser follows with a GET', async () => {
    const html = await (await request('/posts/1')).text()
    const response = await submitForm(`${server.url}/posts/old`, html, 'Touch', {})
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/posts/new')
  })
})

describe('client-side navigation', () => {
  it("gets each page's payload from /_rsc, which no cache may keep", async () => {
    const post = await rsc('/posts/1')
    expect(post.status).toBe(200)
    expect(post.headers.get('content-type')).toContain('text/x-component')
    expect(post.headers.get('cache-control')).toBe('no-store')
    expect(await post.text()).toContain('Post 1')
    expect(await (await rsc('/blog/hello')).text()).toContain('Root and hello')
  })

  it('still answers the _.rsc suffix, for a page whose scripts loaded before /_rsc', async () => {
    const legacy = await request('/posts/1_.rsc')
    expect(legacy.headers.get('content-type')).toContain('text/x-component')
    expect(legacy.headers.get('cache-control')).toBe('no-store')
    expect(await legacy.text()).toContain('Post 1')
  })

  it('turns away a request to /_rsc that names no page', async () => {
    expect((await request('/_rsc')).status).toBe(400)
  })

  it("leaves the pages' own responses to caches", async () => {
    expect((await request('/posts/1')).headers.get('cache-control')).toBeNull()
  })
})

describe('the dev server', () => {
  // the status of a GET / sent with `host` as its Host header, which fetch() leaves alone
  const statusFor = (host: string) =>
    new Promise<number>((resolve, reject) => {
      const url = new URL(server.url)
      const request = get(
        { host: url.hostname, port: url.port, path: '/', headers: { host } },
        (response) => {
          response.resume()
          resolve(response.statusCode ?? 0)
        },
      )
      request.on('error', reject)
    })

  it('answers the hostnames ALLOWED_HOSTS gives it, and refuses others', async () => {
    expect(await statusFor('corben.local')).toBe(200)
    expect(await statusFor('www.example.test')).toBe(200)
    expect(await statusFor('evil.example')).toBe(403)
  })
})

describe('client components', () => {
  it('render when a server component loads one with React.lazy, next to a server component a page imports as it renders', async () => {
    const html = (await (await request('/imports')).text()).replaceAll('<!-- -->', '')
    expect(html).toContain('Lazy clicks: 0')
    expect(html).toContain('<p>Imported for the page</p>')
    // the payload names the client component, for the browser to load
    const payload = await (await rsc('/imports')).text()
    expect(payload).toContain('LazyCounter')
  })

  it('build asset URLs with the helpers from the client entry', async () => {
    const html = await (await request('/')).text()
    const id = '01a0d75d-70c6-75de-bf9b-e42213d15194'
    expect(html).toContain(`href="/d/${id}"`)
    expect(html).toMatch(
      new RegExp(`srcSet="/d/${id}/\\w+\\?res=%401x 1x, /d/${id}/\\w+\\?res=%402x 2x"`),
    )
  })
})

// the post page, and the action id in its form with the button `button`
const formOf = async (button: string) => {
  const html = await (await request('/posts/1')).text()
  const form = [...html.matchAll(/<form\b[^>]*>([\s\S]*?)<\/form>/g)]
    .map((match) => match[1])
    .find((inner) => inner.includes(`>${button}<`))
  return { html, actionId: /name="\$ACTION_ID_([^"]+)"/.exec(form ?? '')?.[1] }
}

describe('server actions', () => {
  // the action of the form with the button `button`, called as the page's JavaScript calls it
  const call = async (button: string) => {
    const { actionId } = await formOf(button)
    expect(actionId).toBeDefined()
    return rsc('/posts/1', { method: 'POST', headers: { 'x-rsc-action': actionId! }, body: '[]' })
  }

  it("answer the page's JavaScript with what they return, and not the page", async () => {
    const response = await call('Ping')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/x-component')
    const answer = await response.text()
    expect(answer).toContain('pong from the action')
    expect(answer).not.toContain('Touch')
  })

  it('answer a form posted without JavaScript with the page, rendered after them', async () => {
    const { html } = await formOf('Ping')
    const response = await submitForm(`${server.url}/posts/1`, html, 'Ping', {})
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('>Touch<')
  })

  it('send the browser on from a redirect(), with JavaScript or without', async () => {
    const answer = await (await call('Away')).text()
    expect(answer).toContain('/posts/2')
    expect(answer).not.toContain('Touch')
    const { html } = await formOf('Away')
    const posted = await submitForm(`${server.url}/posts/1`, html, 'Away', {})
    expect(posted.status).toBe(303)
    expect(posted.headers.get('location')).toBe('/posts/2')
  })
})

describe('requests without a session', () => {
  it('run a public action, and are turned away from the others before they run', async () => {
    const { html } = await formOf('Boom')
    expect((await submitForm(`${server.url}/posts/1`, html, 'Touch', {})).status).toBe(200)
    // boom throws as it runs, which would answer with a 500
    expect((await submitForm(`${server.url}/posts/1`, html, 'Boom', {})).status).toBe(401)
  })

  it("are turned away from an action that isn't public when JavaScript calls it", async () => {
    const { actionId } = await formOf('Boom')
    expect(actionId).toBeDefined()
    const call = await rsc('/posts/1', {
      method: 'POST',
      headers: { 'x-rsc-action': actionId! },
      body: '[]',
    })
    expect(call.status).toBe(401)
  })

  it('send bodies of up to 1 MB, whether they say their length or stream', async () => {
    const tooBig = 'x'.repeat(1024 * 1024 + 1)
    expect((await request('/api/hello', { method: 'POST', body: tooBig })).status).toBe(413)
    const streamed = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(tooBig))
        controller.close()
      },
    })
    const response = await request('/api/hello', {
      method: 'POST',
      body: streamed,
      duplex: 'half',
    } as RequestInit)
    expect(response.status).toBe(413)
    const within = 'x'.repeat(1024 * 1024)
    const taken = await request('/api/hello', { method: 'POST', body: within })
    expect(await taken.text()).toBe(`hello got ${within}`)
  })
})

describe('route handlers', () => {
  it("answers with the function for the request's method, which reads the request from ctx", async () => {
    expect(await (await request('/api/hello?q=1')).json()).toEqual({ name: 'hello', q: '1' })
    const post = await request('/api/hello', { method: 'POST', body: 'a body' })
    expect(await post.text()).toBe('hello got a body')
  })

  it('answers HEAD from GET, OPTIONS with the methods there are, and the others with a 405', async () => {
    const head = await request('/api/hello', { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-type')).toContain('application/json')
    expect(await head.text()).toBe('')
    const options = await request('/api/hello', { method: 'OPTIONS' })
    expect(options.status).toBe(204)
    expect(options.headers.get('allow')).toBe('GET, HEAD, POST, OPTIONS')
    expect((await request('/api/hello', { method: 'DELETE' })).status).toBe(405)
  })

  it('answers a notFound() with a 404, and a redirect() with a redirect', async () => {
    expect((await request('/api/missing')).status).toBe(404)
    const redirect = await request('/api/old')
    expect(redirect.status).toBe(307)
    expect(redirect.headers.get('location')).toBe('/api/new')
  })

  it('has the browser load its URL as a document on client-side navigation', async () => {
    const payload = await rsc('/api/hello')
    expect(payload.headers.get('content-type')).toContain('text/x-component')
    expect(await payload.text()).toContain('"document":true')
  })
})

describe('no-JS mode', () => {
  it('sends a page whose content streams in whole, with no script to put it in place', async () => {
    const page = await (await request('/streamed?__nojs')).text()
    expect(page).toContain('Item 499, of')
    expect(page).not.toContain('<script')
    // with JavaScript, a script puts it in place
    expect(await (await request('/streamed')).text()).toContain('<script')
  })

  it('reloads a browser with JavaScript off into it on the same page, whatever its path', async () => {
    expect(await (await request('/posts/1?a=1')).text()).toContain(
      'content="0; url=?a=1&amp;__nojs"',
    )
    // a path that reads as another host once it's the whole URL
    const page = await (await request('//example.org')).text()
    expect(page).toContain('content="0; url=?__nojs"')
    expect(page).not.toContain('url=//')
  })
})

describe('sitemaps', () => {
  it('serves a sitemap.ts as sitemap.xml', async () => {
    const response = await request('/sitemap.xml')
    expect(response.headers.get('content-type')).toBe('application/xml')
    expect(await response.text()).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        '<url>',
        `<loc>${server.url}/</loc>`,
        '</url>',
        '<url>',
        `<loc>${server.url}/posts/1?a=1&amp;b=2</loc>`,
        '<lastmod>2026-01-02T03:04:05.000Z</lastmod>',
        '</url>',
        '</urlset>',
        '',
      ].join('\n'),
    )
  })
})

describe('errors', () => {
  // the trace id for a request that makes an error on purpose
  const expected = (name: string) => ({ headers: { 'x-trace-id': `expected-${name}` } })
  const failures = (traceId: string) =>
    logLines(server.output()).filter((line) => line.traceId === traceId && line.level === 'error')

  it('answers a page that throws with a 500, and the page data for the browser to render its error.tsx', async () => {
    const response = await request('/boom', expected('boom'))
    expect(response.status).toBe(500)
    const html = await response.text()
    expect(html).toContain('self.__NO_HYDRATE=1')
    // the error's digest, which the error page gets, is the request's trace id
    expect(html).toContain('expected-boom')
    expect(failures('expected-boom')).toMatchObject([
      { labels: ['Request', 'Render'], message: 'failed', error: 'Expected: the page broke' },
    ])
  })

  it('treats an error from generateMetadata() or the root layout the same way', async () => {
    expect((await request('/blog/meta-broken', expected('metadata'))).status).toBe(500)
    expect(failures('expected-metadata')).toMatchObject([{ error: 'Expected: the metadata broke' }])
    expect((await request('/?break-layout', expected('layout'))).status).toBe(500)
    expect(failures('expected-layout')).toMatchObject([{ error: 'Expected: the layout broke' }])
  })

  it('keeps the rest of the page for an error inside a Suspense boundary', async () => {
    const response = await request('/blog/deep', expected('deep'))
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('<header>Fixture site</header>')
    expect(failures('expected-deep')).toMatchObject([
      { error: 'Expected: a part of the post broke' },
    ])
  })

  it("rejects an error.tsx without 'use client'", async () => {
    const response = await request('/server-error-page', expected('server-error-page'))
    expect(response.status).toBe(500)
    expect(failures('expected-server-error-page')).toMatchObject([
      {
        error:
          "/src/app/server-error-page/error.tsx needs 'use client' at its top: an error page is a client component",
      },
    ])
  })
})

it('keeps serving once the framework reloads, as the dev server does when it finds new dependencies', async () => {
  const reloads = () => server.output().split('(rsc) hot updated').length
  const before = reloads()
  const now = new Date()
  utimesSync(fileURLToPath(new URL('../src/framework/context.ts', import.meta.url)), now, now)
  for (let waited = 0; reloads() === before && waited < 10_000; waited += 50) await sleep(50)
  expect(reloads()).toBeGreaterThan(before)
  expect((await request('/posts/1')).status).toBe(200)
})

it('logs no errors but the ones the tests make', () => {
  const errors = logLines(server.output()).filter(
    (line) => line.level === 'error' && !String(line.traceId).startsWith('expected-'),
  )
  expect(errors).toEqual([])
})
