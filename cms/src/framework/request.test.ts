import { describe, expect, it } from 'vitest'
import {
  createRscRenderRequest,
  isManagePath,
  isNojs,
  parseRenderRequest,
  toNojsUrl,
} from './request.ts'

describe('parseRenderRequest', () => {
  it('reads a request to /_rsc as an RSC request for the page in its x-rsc-url header', () => {
    const parsed = parseRenderRequest(
      new Request('http://site.test/_rsc', { headers: { 'x-rsc-url': '/notes/1?q=1' } }),
    )
    expect(parsed).toMatchObject({ isRsc: true, isAction: false })
    expect(parsed.url.href).toBe('http://site.test/notes/1?q=1')
    expect(parsed.request.url).toBe('http://site.test/notes/1?q=1')
  })

  it('keeps a page path that reads as another host on this one', () => {
    const parsed = parseRenderRequest(
      new Request('http://site.test/_rsc', { headers: { 'x-rsc-url': '//example.org/x' } }),
    )
    expect(parsed.url.host).toBe('site.test')
    expect(parsed.url.pathname).toBe('//example.org/x')
  })

  it('rejects a request to /_rsc without a page path', () => {
    expect(() => parseRenderRequest(new Request('http://site.test/_rsc'))).toThrow(
      'Missing x-rsc-url',
    )
    const relative = new Request('http://site.test/_rsc', { headers: { 'x-rsc-url': 'notes' } })
    expect(() => parseRenderRequest(relative)).toThrow('Missing x-rsc-url')
  })

  it('still reads the _.rsc suffix /_rsc replaced, as an RSC request for the path without it', () => {
    const parsed = parseRenderRequest(new Request('http://site.test/notes/1_.rsc?q=1'))
    expect(parsed).toMatchObject({ isRsc: true, isAction: false })
    expect(parsed.url.href).toBe('http://site.test/notes/1?q=1')
    expect(parsed.request.url).toBe('http://site.test/notes/1?q=1')
  })

  it('reads the server action id of an RSC post', () => {
    const parsed = parseRenderRequest(
      new Request('http://site.test/_rsc', {
        method: 'POST',
        headers: { 'x-rsc-url': '/manage', 'x-rsc-action': 'action-id' },
      }),
    )
    expect(parsed).toMatchObject({ isRsc: true, isAction: true, actionId: 'action-id' })
    expect(parsed.url.pathname).toBe('/manage')
  })

  it('rejects an RSC post without an action id', () => {
    const request = new Request('http://site.test/_rsc', {
      method: 'POST',
      headers: { 'x-rsc-url': '/manage' },
    })
    expect(() => parseRenderRequest(request)).toThrow('Missing action id')
  })

  it('reads other requests as HTML, and posts as form submissions', () => {
    expect(parseRenderRequest(new Request('http://site.test/page1'))).toMatchObject({
      isRsc: false,
      isAction: false,
    })
    const post = parseRenderRequest(new Request('http://site.test/manage', { method: 'POST' }))
    expect(post).toMatchObject({ isRsc: false, isAction: true })
    expect(post.actionId).toBeUndefined()
  })
})

describe('createRscRenderRequest', () => {
  it("asks /_rsc, with none of the page's URL in its own", () => {
    const request = createRscRenderRequest('http://site.test/at/1/advertising?q=1#top')
    expect(request.url).toBe('http://site.test/_rsc')
    expect(request.headers.get('x-rsc-url')).toBe('/at/1/advertising?q=1')
  })

  it('builds requests that parseRenderRequest reads back', () => {
    const navigation = parseRenderRequest(createRscRenderRequest('http://site.test/notes?q=1'))
    expect(navigation).toMatchObject({ isRsc: true, isAction: false })
    expect(navigation.url.href).toBe('http://site.test/notes?q=1')

    // a path and query with characters a header can't hold, which the URL parser encoded
    const encoded = parseRenderRequest(createRscRenderRequest('http://site.test/заметки?q=ё'))
    expect(encoded.url.href).toBe(new URL('http://site.test/заметки?q=ё').href)

    const action = parseRenderRequest(
      createRscRenderRequest('http://site.test/manage', { id: 'action-id', body: 'args' }),
    )
    expect(action).toMatchObject({ isRsc: true, isAction: true, actionId: 'action-id' })
  })
})

describe('no-JS mode', () => {
  it('is a query flag', () => {
    expect(isNojs(new URL('http://site.test/page2?__nojs'))).toBe(true)
    expect(isNojs(new URL('http://site.test/page2'))).toBe(false)
  })

  it('is the query, with the rest of the URL left to the page it refreshes', () => {
    expect(toNojsUrl(new URL('http://site.test/page2'))).toBe('?__nojs')
    expect(toNojsUrl(new URL('http://site.test/page2?a=1'))).toBe('?a=1&__nojs')
    // a path that would read as another host stays out of it
    const target = toNojsUrl(new URL('http://site.test//example.org'))
    expect(new URL(target, 'http://site.test//example.org').href).toBe(
      'http://site.test//example.org?__nojs',
    )
  })
})

describe('isManagePath', () => {
  it('matches /manage and paths below it only', () => {
    expect(isManagePath('/manage')).toBe(true)
    expect(isManagePath('/manage/notes')).toBe(true)
    expect(isManagePath('/manager')).toBe(false)
    expect(isManagePath('/')).toBe(false)
  })
})
