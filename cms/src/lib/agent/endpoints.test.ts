import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, createRequestContext, setDatabases } from '../../framework/context.ts'
import { AgentTokenStore, type AgentScope } from '../../services/AgentTokenStore.ts'
import { createTestDb, type TestDb } from '../../test/db.ts'
import { captureLogger } from '../../test/logger.ts'
import { loadSharp } from '../sharp.ts'
import { agentEndpoints } from './endpoints.ts'

vi.mock('../../framework/site_config.ts', () => ({
  getSiteConfig: () => ({
    locales: { default: 'en', locales: [{ code: 'en' }, { code: 'ru' }] },
  }),
}))

const SITE = 'http://site.test'

// what the agents' endpoints answer `request` with, or a 418 from the middleware
// after them for a request that isn't theirs
async function send(testDb: TestDb, request: Request): Promise<Response> {
  const { logger } = captureLogger()
  const ctx = createRequestContext(new Context(), {
    request,
    url: new URL(request.url),
    params: {},
    logger: logger.child('Request'),
    rsc: false,
  })
  setDatabases(ctx, testDb)
  return agentEndpoints(ctx, async () => new Response(null, { status: 418 }))
}

async function issue(testDb: TestDb, scope: AgentScope) {
  return new AgentTokenStore(testDb.derivedDb).issue('u1', scope)
}

// An MCP client: a JSON-RPC request to the endpoint with the token, and its answer
function mcp(testDb: TestDb, token: string) {
  let id = 0
  const rpc = async (method: string, params?: unknown) => {
    const response = await send(
      testDb,
      new Request(`${SITE}/manage/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
      }),
    )
    return (await response.json()) as {
      result?: { content?: { text: string }[]; isError?: boolean; [key: string]: unknown }
      error?: { code: number; message: string }
    }
  }
  // a tool's result: its output, or its error's text
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const { result, error } = await rpc('tools/call', { name, arguments: args })
    if (error) throw new Error(error.message)
    const text = result?.content?.[0]?.text ?? ''
    return result?.isError ? { error: text } : JSON.parse(text)
  }
  return { rpc, call }
}

async function png(): Promise<Buffer> {
  const sharp = await loadSharp()
  return sharp({ create: { width: 3, height: 2, channels: 3, background: '#f00' } })
    .png()
    .toBuffer()
}

const upload = (testDb: TestDb, token: string, body: Buffer, type: string, filename: string) =>
  send(
    testDb,
    new Request(`${SITE}/manage/upload?filename=${filename}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': type },
      body: new Uint8Array(body),
    }),
  )

describe('agentEndpoints', () => {
  afterEach(() => vi.useRealTimers())

  it("leaves other requests to the middleware after it, the admin's included", async () => {
    using testDb = await createTestDb()
    expect((await send(testDb, new Request(`${SITE}/manage`))).status).toBe(418)
    expect((await send(testDb, new Request(`${SITE}/posts`))).status).toBe(418)
  })

  describe('the link', () => {
    it('shows the brief, with the token, for five minutes', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      using testDb = await createTestDb()
      const { code, token } = await issue(testDb, 'write')

      const response = await send(testDb, new Request(`${SITE}/manage/agent-access/${code}`))
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8')
      expect(response.headers.get('cache-control')).toBe('no-store')
      const brief = await response.text()
      expect(brief).toContain(token)
      expect(brief).toContain(`${SITE}/manage/mcp`)
      expect(brief).toContain('## Uploading a file')
      // the opening lines, which a chat previews, without the token
      expect(brief.split('\n').slice(0, 6).join('\n')).not.toContain(token)

      vi.setSystemTime(Date.now() + 5 * 60 * 1000)
      const later = await send(testDb, new Request(`${SITE}/manage/agent-access/${code}`))
      expect(later.status).toBe(404)
      expect(await later.text()).not.toContain(token)
    })

    it("tells a read token's agent nothing of uploading", async () => {
      using testDb = await createTestDb()
      const { code } = await issue(testDb, 'read')
      const brief = await (
        await send(testDb, new Request(`${SITE}/manage/agent-access/${code}`))
      ).text()
      expect(brief).not.toContain('## Uploading a file')
    })

    it('shows nothing for a code that was never a link', async () => {
      using testDb = await createTestDb()
      const response = await send(testDb, new Request(`${SITE}/manage/agent-access/nope`))
      expect(response.status).toBe(404)
    })
  })

  describe('MCP', () => {
    it('takes a token that works, and nothing else', async () => {
      using testDb = await createTestDb()
      const post = (headers: Record<string, string>) =>
        send(
          testDb,
          new Request(`${SITE}/manage/mcp`, {
            method: 'POST',
            headers,
            body: '{"jsonrpc": "2.0", "id": 1, "method": "ping"}',
          }),
        )
      const none = await post({})
      expect(none.status).toBe(401)
      expect(none.headers.get('www-authenticate')).toBe('Bearer')
      expect((await post({ authorization: 'Bearer bcms_nope' })).status).toBe(401)

      const { token } = await issue(testDb, 'read')
      expect((await post({ authorization: `Bearer ${token}` })).status).toBe(200)
      expect(
        (await post({ authorization: `Bearer ${token}`, origin: 'https://evil.test' })).status,
      ).toBe(403)
    })

    it('initializes with the version the client asks for, when it speaks it', async () => {
      using testDb = await createTestDb()
      const { rpc } = mcp(testDb, (await issue(testDb, 'read')).token)
      const { result } = await rpc('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '1' },
      })
      expect(result).toMatchObject({
        protocolVersion: '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'bananacms' },
      })
      expect((await rpc('initialize', { protocolVersion: '1999-01-01' })).result).toMatchObject({
        protocolVersion: '2025-11-25',
      })
    })

    it('answers a notification with a 202 and no body', async () => {
      using testDb = await createTestDb()
      const { token } = await issue(testDb, 'read')
      const response = await send(
        testDb,
        new Request(`${SITE}/manage/mcp`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}` },
          body: '{"jsonrpc": "2.0", "method": "notifications/initialized"}',
        }),
      )
      expect(response.status).toBe(202)
      expect(await response.text()).toBe('')
    })

    it('lists the tools that read to a read token, and all of them to a write token', async () => {
      using testDb = await createTestDb()
      const names = async (scope: AgentScope) => {
        const { result } = await mcp(testDb, (await issue(testDb, scope)).token).rpc('tools/list')
        return (result?.tools as { name: string }[]).map((t) => t.name)
      }
      const read = await names('read')
      expect(read).toContain('get_post')
      expect(read).not.toContain('create_post')
      expect(await names('write')).toEqual(expect.arrayContaining(['create_post', 'delete_tag']))
    })

    it("turns away a read token's writes, and arguments a tool doesn't take", async () => {
      using testDb = await createTestDb()
      const reader = mcp(testDb, (await issue(testDb, 'read')).token)
      expect(await reader.call('create_tag', { name: { en: 'x' }, slug: 'x' })).toEqual({
        error: 'This token reads only, and create_tag writes',
      })
      const writer = mcp(testDb, (await issue(testDb, 'write')).token)
      expect((await writer.call('create_tag', { name: 'x', slug: 'x' })).error).toMatch(
        /^The arguments aren't what create_tag takes/,
      )
      expect((await writer.call('create_tag', { name: { fr: 'x' }, slug: 'x' })).error).toBe(
        'The site has no language "fr": its languages are en, ru',
      )
      await expect(writer.call('no_such_tool')).rejects.toThrow("There's no tool no_such_tool")
    })

    it('writes a post as the admin would, and reads it back in each language', async () => {
      using testDb = await createTestDb()
      const { call } = mcp(testDb, (await issue(testDb, 'write')).token)
      const category = await call('create_category', { name: { en: 'News' }, slug: 'news' })
      const tag = await call('create_tag', {
        name: { en: 'Harbour', ru: 'Гавань' },
        slug: 'harbour',
      })

      const created = await call('create_post', {
        name: { en: 'Morning', ru: 'Утро' },
        slug: 'morning',
        category: category.id,
        tags: [tag.shortid],
        attributes: [{ key: 'mood', translatable: true, translations: { en: 'calm', ru: 'тихо' } }],
        blocks: [
          {
            type: 'text',
            key: 'body',
            contentType: 'markdown',
            translations: { en: 'The **sea**', ru: 'Море' },
          },
          {
            type: 'group',
            key: 'gallery',
            blocks: [{ type: 'meta', key: 'layout', text: 'grid' }],
          },
        ],
      })
      expect(created).toMatchObject({
        name: { en: 'Morning', ru: 'Утро' },
        slug: 'morning',
        status: 'draft',
        category: { id: category.id, slug: 'news' },
        tags: [{ id: tag.id, name: 'Harbour' }],
        attributes: [{ key: 'mood', translatable: true, translations: { en: 'calm', ru: 'тихо' } }],
        blocks: [
          { type: 'text', key: 'body', translations: { en: 'The **sea**', ru: 'Море' } },
          { type: 'group', key: 'gallery', blocks: [{ type: 'meta', text: 'grid' }] },
        ],
      })
      expect(await call('get_post', { id: created.shortid })).toEqual(created)

      // blocks alone: the name, the tags and the attributes stay
      const updated = await call('update_post', {
        id: created.id,
        status: 'published',
        blocks: [{ type: 'text', key: 'body', translations: { en: 'The bay' } }],
      })
      expect(updated).toMatchObject({
        name: { en: 'Morning', ru: 'Утро' },
        status: 'published',
        tags: [{ id: tag.id }],
        attributes: created.attributes,
        blocks: [{ type: 'text', key: 'body', translations: { en: 'The bay' } }],
      })

      const list = await call('list_posts', { search: 'bay' })
      expect(list).toMatchObject({ total: 1, posts: [{ id: created.id, status: 'published' }] })
      expect(await call('list_posts', { status: 'draft' })).toMatchObject({ total: 0 })
    })

    it('keeps a category with posts, and deletes one without', async () => {
      using testDb = await createTestDb()
      const { call } = mcp(testDb, (await issue(testDb, 'write')).token)
      const category = await call('create_category', { name: { en: 'News' }, slug: 'news' })
      const post = await call('create_post', {
        name: { en: 'One' },
        slug: 'one',
        category: category.id,
      })
      expect((await call('delete_category', { id: category.id })).error).toMatch(
        /has 1 posts, which deleting it would delete too/,
      )
      expect(await call('delete_post', { id: post.id })).toEqual({ deleted: post.id })
      expect(await call('delete_category', { id: category.id })).toEqual({ deleted: category.id })
      expect((await call('get_category', { id: category.id })).error).toBe(
        `There's no category ${category.id}`,
      )
    })

    it("writes a page's blocks by its key", async () => {
      using testDb = await createTestDb()
      const { call } = mcp(testDb, (await issue(testDb, 'write')).token)
      await call('create_page', {
        key: 'about',
        blocks: [{ type: 'text', key: 'title', translations: { en: 'About', ru: 'О нас' } }],
      })
      await call('update_page', {
        id: 'about',
        blocks: [{ type: 'text', key: 'title', translations: { en: 'About us' } }],
      })
      expect(await call('get_page', { id: 'about' })).toMatchObject({
        key: 'about',
        blocks: [{ type: 'text', key: 'title', translations: { en: 'About us' } }],
      })
    })
  })

  describe('the upload', () => {
    it('keeps an image an image block can show, for a write token', async () => {
      using testDb = await createTestDb()
      const { token } = await issue(testDb, 'write')
      const response = await upload(testDb, token, await png(), 'image/png', 'red.png')
      expect(response.status).toBe(201)
      const asset = (await response.json()) as { id: string; url: string }
      expect(asset).toMatchObject({ filename: 'red.png', mime: 'image/png' })
      expect(asset.url).toBe(`${SITE}/d/${asset.id}`)

      const { call } = mcp(testDb, token)
      expect(await call('get_asset', { id: asset.id })).toMatchObject({
        mime: 'image/png',
        content: { type: 'image', width: 3, height: 2 },
      })
      const category = await call('create_category', { name: { en: 'News' }, slug: 'news' })
      const post = await call('create_post', {
        name: { en: 'Red' },
        slug: 'red',
        category: category.id,
        blocks: [{ type: 'image', key: 'cover', assetId: asset.id, alt: { en: 'Red' } }],
      })
      expect(post.blocks).toEqual([
        { type: 'image', key: 'cover', assetId: asset.id, alt: { en: 'Red' } },
      ])
    })

    it("takes no image block of a file that isn't an image, or of no file", async () => {
      using testDb = await createTestDb()
      const { token } = await issue(testDb, 'write')
      const text = await upload(testDb, token, Buffer.from('notes'), 'text/plain', 'notes.txt')
      const { id } = (await text.json()) as { id: string }
      const { call } = mcp(testDb, token)
      const category = await call('create_category', { name: { en: 'News' }, slug: 'news' })
      const post = (assetId: string) =>
        call('create_post', {
          name: { en: 'Notes' },
          slug: 'notes',
          category: category.id,
          blocks: [{ type: 'image', key: 'cover', assetId, alt: {} }],
        })
      expect((await post(id)).error).toBe(
        `The asset ${id} is text/plain, and an image block's is an image`,
      )
      expect((await post('nope')).error).toMatch(/^There's no asset nope: upload the file first/)
    })

    it('turns away a read token, a form, and an empty body', async () => {
      using testDb = await createTestDb()
      const reader = (await issue(testDb, 'read')).token
      expect((await upload(testDb, reader, await png(), 'image/png', 'a.png')).status).toBe(403)
      const writer = (await issue(testDb, 'write')).token
      expect(
        (await upload(testDb, writer, Buffer.from('x'), 'multipart/form-data', 'a.png')).status,
      ).toBe(415)
      expect((await upload(testDb, writer, Buffer.alloc(0), 'image/png', 'a.png')).status).toBe(400)
    })
  })
})
