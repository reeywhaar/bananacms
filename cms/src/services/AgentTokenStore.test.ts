import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentToken } from '../lib/db/derivedSchema.ts'
import { createTestDb } from '../test/db.ts'
import { AgentTokenStore } from './AgentTokenStore.ts'

const MINUTE = 60 * 1000
const START = new Date('2026-12-13T10:00:00.000Z')

describe('AgentTokenStore', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(START)
  })
  afterEach(() => vi.useRealTimers())

  it("shows a link's token, which works as the user who made the link", async () => {
    using testDb = await createTestDb()
    const tokens = new AgentTokenStore(testDb.derivedDb)
    const issued = await tokens.issue('u1', 'write')

    expect(issued.token).toMatch(/^bcms_/)
    const opened = await tokens.openLink(issued.code)
    expect(opened?.token).toBe(issued.token)
    expect(await tokens.authenticate(issued.token)).toMatchObject({
      id: issued.id,
      userId: 'u1',
      scope: 'write',
      name: issued.name,
    })
  })

  it('keeps hashes, and a key that makes the token only with the code', async () => {
    using testDb = await createTestDb()
    const tokens = new AgentTokenStore(testDb.derivedDb)
    const { token, code } = await tokens.issue('u1', 'read')

    const [row] = await testDb.derivedDb.select().from(agentToken).all()
    expect(JSON.stringify(row)).not.toContain(token.slice('bcms_'.length))
    expect(JSON.stringify(row)).not.toContain(code)
    expect(row.linkKey).not.toBeNull()

    vi.setSystemTime(START.getTime() + 5 * MINUTE)
    await tokens.sweep(Date.now())
    const [swept] = await testDb.derivedDb.select().from(agentToken).all()
    expect(swept.linkKey).toBeNull()
    expect(await tokens.authenticate(token)).toBeDefined()
  })

  it('shows the token for 5 minutes, which works for 30', async () => {
    using testDb = await createTestDb()
    const tokens = new AgentTokenStore(testDb.derivedDb)
    const { token, code } = await tokens.issue('u1', 'write')

    vi.setSystemTime(START.getTime() + 5 * MINUTE - 1)
    expect(await tokens.openLink(code)).toBeDefined()
    vi.setSystemTime(START.getTime() + 5 * MINUTE)
    expect(await tokens.openLink(code)).toBeUndefined()

    vi.setSystemTime(START.getTime() + 30 * MINUTE - 1)
    expect(await tokens.authenticate(token)).toBeDefined()
    vi.setSystemTime(START.getTime() + 30 * MINUTE)
    expect(await tokens.authenticate(token)).toBeUndefined()
  })

  it('turns away what was never a token, or a link', async () => {
    using testDb = await createTestDb()
    const tokens = new AgentTokenStore(testDb.derivedDb)
    const { token, code } = await tokens.issue('u1', 'write')

    expect(await tokens.authenticate(token.slice('bcms_'.length))).toBeUndefined()
    expect(await tokens.authenticate('bcms_nope')).toBeUndefined()
    expect(await tokens.openLink(code + 'x')).toBeUndefined()
    expect(await tokens.openLink(token)).toBeUndefined()
  })

  it('extends a token by 30 minutes, to a day from now at the most', async () => {
    using testDb = await createTestDb()
    const tokens = new AgentTokenStore(testDb.derivedDb)
    const { id, token } = await tokens.issue('u1', 'write')

    const extended = await tokens.extend('u1', id)
    expect(extended?.expiresAt).toBe(new Date(START.getTime() + 60 * MINUTE).toISOString())
    for (let i = 0; i < 60; i++) await tokens.extend('u1', id)
    const capped = await tokens.extend('u1', id)
    expect(capped?.expiresAt).toBe(new Date(START.getTime() + 24 * 60 * MINUTE).toISOString())

    vi.setSystemTime(START.getTime() + 24 * 60 * MINUTE - 1)
    expect(await tokens.authenticate(token)).toBeDefined()
  })

  it("extends and revokes the user's own tokens only, while they work", async () => {
    using testDb = await createTestDb()
    const tokens = new AgentTokenStore(testDb.derivedDb)
    const { id, token } = await tokens.issue('u1', 'write')

    expect(await tokens.extend('u2', id)).toBeUndefined()
    expect(await tokens.revoke('u2', id)).toBe(false)
    expect(await tokens.authenticate(token)).toBeDefined()

    expect(await tokens.revoke('u1', id)).toBe(true)
    expect(await tokens.authenticate(token)).toBeUndefined()
    expect(await tokens.extend('u1', id)).toBeUndefined()
  })

  it("lists the user's tokens that work, and deletes the expired ones", async () => {
    using testDb = await createTestDb()
    const tokens = new AgentTokenStore(testDb.derivedDb)
    const first = await tokens.issue('u1', 'read')
    vi.setSystemTime(START.getTime() + 20 * MINUTE)
    const second = await tokens.issue('u1', 'write')
    await tokens.issue('u2', 'write')

    expect((await tokens.listForUser('u1')).map((t) => t.id)).toEqual([first.id, second.id])
    vi.setSystemTime(START.getTime() + 30 * MINUTE)
    expect((await tokens.listForUser('u1')).map((t) => t.id)).toEqual([second.id])
    expect(await testDb.derivedDb.select().from(agentToken).all()).toHaveLength(2)
  })
})
