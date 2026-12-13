import { createHmac, randomBytes } from 'node:crypto'
import { and, asc, eq, gt, isNotNull, lte } from 'drizzle-orm'
import { v7 } from 'uuid'
import type { DerivedDb } from '../lib/db/client.ts'
import { agentToken } from '../lib/db/derivedSchema.ts'
import { sha256hex } from './password.ts'

// what an agent's token lets it do: read, or read and write
export type AgentScope = 'read' | 'write'

// How long a link shows its token: long enough to paste it into an agent and for
// the agent to read it, and short enough that the link in a chat's history or a
// proxy's log shows nothing by the time anybody else looks
export const AGENT_LINK_TTL_MS = 5 * 60 * 1000

// how long a token works from when its link is made, and how much longer each
// extension makes it work
export const AGENT_TOKEN_TTL_MS = 30 * 60 * 1000

// the furthest from the moment it's extended that a token works until
export const AGENT_TOKEN_MAX_MS = 24 * 60 * 60 * 1000

// what a token's text starts with, which says what it is to a person or a scanner
// of leaked secrets
const TOKEN_PREFIX = 'bcms_'

export type AgentToken = {
  id: string
  userId: string
  scope: AgentScope
  // what the log calls the agent
  name: string
  createdAt: string
  expiresAt: string
  linkExpiresAt: string
}

// The tokens of agent access links, in derived.db. A link, made by a signed-in
// user, shows a token for AGENT_LINK_TTL_MS, and the token works as that user for
// AGENT_TOKEN_TTL_MS, or longer once extended, and is then deleted. A row keeps
// the SHA-256 of the token and of the link's code, and a key that, with the code,
// makes the token, until the link stops showing it: a copy of derived.db, like the
// one in a backup, holds no token that works.
export class AgentTokenStore {
  private db: DerivedDb

  constructor(db: DerivedDb) {
    this.db = db
  }

  // A new token for `userId`, with the code of the link that shows it
  async issue(
    userId: string,
    scope: AgentScope,
  ): Promise<AgentToken & { code: string; token: string }> {
    const now = Date.now()
    await this.sweep(now)
    const code = randomBytes(32).toString('base64url')
    const linkKey = randomBytes(32).toString('base64url')
    const token = tokenFor(linkKey, code)
    const issued: AgentToken = {
      id: v7(),
      userId,
      scope,
      name: `agent-${randomBytes(3).toString('hex')}`,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + AGENT_TOKEN_TTL_MS).toISOString(),
      linkExpiresAt: new Date(now + AGENT_LINK_TTL_MS).toISOString(),
    }
    await this.db
      .insert(agentToken)
      .values({ ...issued, tokenHash: sha256hex(token), linkHash: sha256hex(code), linkKey })
    return { ...issued, code, token }
  }

  // the token a link's `code` shows, while the link shows it and the token works
  async openLink(code: string): Promise<(AgentToken & { token: string }) | undefined> {
    const now = new Date().toISOString()
    const row = await this.db
      .select({ ...COLUMNS, linkKey: agentToken.linkKey })
      .from(agentToken)
      .where(
        and(
          eq(agentToken.linkHash, sha256hex(code)),
          gt(agentToken.linkExpiresAt, now),
          gt(agentToken.expiresAt, now),
          isNotNull(agentToken.linkKey),
        ),
      )
      .get()
    if (!row?.linkKey) return undefined
    const { linkKey, ...token } = row
    return { ...token, token: tokenFor(linkKey, code) }
  }

  // the token whose text is `token`, while it works
  async authenticate(token: string): Promise<AgentToken | undefined> {
    if (!token.startsWith(TOKEN_PREFIX)) return undefined
    return this.db
      .select(COLUMNS)
      .from(agentToken)
      .where(
        and(
          eq(agentToken.tokenHash, sha256hex(token)),
          gt(agentToken.expiresAt, new Date().toISOString()),
        ),
      )
      .get()
  }

  // the user's tokens that work, the oldest first
  async listForUser(userId: string): Promise<AgentToken[]> {
    const now = Date.now()
    await this.sweep(now)
    return this.db
      .select(COLUMNS)
      .from(agentToken)
      .where(
        and(eq(agentToken.userId, userId), gt(agentToken.expiresAt, new Date(now).toISOString())),
      )
      .orderBy(asc(agentToken.createdAt))
      .all()
  }

  // Makes one of the user's tokens work AGENT_TOKEN_TTL_MS longer, but no further
  // than AGENT_TOKEN_MAX_MS from now: the token, or undefined when it doesn't work
  async extend(userId: string, id: string): Promise<AgentToken | undefined> {
    const now = Date.now()
    const current = await this.db
      .select(COLUMNS)
      .from(agentToken)
      .where(working(userId, id, now))
      .get()
    if (!current) return undefined
    const expiresAt = new Date(
      Math.min(
        new Date(current.expiresAt).getTime() + AGENT_TOKEN_TTL_MS,
        now + AGENT_TOKEN_MAX_MS,
      ),
    ).toISOString()
    return this.db
      .update(agentToken)
      .set({ expiresAt })
      .where(working(userId, id, now))
      .returning(COLUMNS)
      .get()
  }

  // Deletes one of the user's tokens, which works no more from then: whether it was there
  async revoke(userId: string, id: string): Promise<boolean> {
    const { rowsAffected } = await this.db
      .delete(agentToken)
      .where(and(eq(agentToken.userId, userId), eq(agentToken.id, id)))
    return rowsAffected > 0
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.db.delete(agentToken).where(eq(agentToken.userId, userId))
  }

  // deletes the tokens that have expired, and the keys of the links that have
  async sweep(now: number): Promise<void> {
    const at = new Date(now).toISOString()
    await this.db.delete(agentToken).where(lte(agentToken.expiresAt, at))
    await this.db
      .update(agentToken)
      .set({ linkKey: null })
      .where(and(lte(agentToken.linkExpiresAt, at), isNotNull(agentToken.linkKey)))
  }
}

const COLUMNS = {
  id: agentToken.id,
  userId: agentToken.userId,
  scope: agentToken.scope,
  name: agentToken.name,
  createdAt: agentToken.createdAt,
  expiresAt: agentToken.expiresAt,
  linkExpiresAt: agentToken.linkExpiresAt,
}

const working = (userId: string, id: string, now: number) =>
  and(
    eq(agentToken.userId, userId),
    eq(agentToken.id, id),
    gt(agentToken.expiresAt, new Date(now).toISOString()),
  )

const tokenFor = (linkKey: string, code: string): string =>
  TOKEN_PREFIX + createHmac('sha256', linkKey).update(code).digest('base64url')
