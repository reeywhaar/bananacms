import { index, integer, text, sqliteTable } from 'drizzle-orm/sqlite-core'

// authtoken lives in derived.db — a separate database from the main database.db.
// No FK to user.id because cross-database foreign keys are not supported in SQLite.
export const authtoken = sqliteTable(
  'authtoken',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    // the SHA-256 hex of the session's token, which only the cookie holds
    tokenHash: text('tokenHash').notNull().unique(),
    userId: text('userId').notNull(),
    expiresAt: text('expiresAt').notNull(),
  },
  (t) => [index('authtoken_ix_userId').on(t.userId)],
)

// One row, in derived.db rather than the main database: the digest it holds
// describes the main database, and recording it there would change what the
// next backup measures.
export const backupState = sqliteTable('backup_state', {
  singleton: integer('singleton').primaryKey(),
  digest: text('digest').notNull(),
  pushedAt: integer('pushedAt').notNull(),
})

// Invitations, which create the user named in them, and recovery links, which
// set a new password for a user: each lets someone set a password once, until it
// expires (PasswordTokenStore). A row keeps the token's SHA-256, not the token.
export const passwordToken = sqliteTable(
  'password_token',
  {
    id: integer('id').primaryKey(),
    tokenHash: text('tokenHash').notNull().unique(),
    kind: text('kind', { enum: ['invite', 'recover'] }).notNull(),
    // a recovery link's user
    userId: text('userId'),
    // the name an invitation creates
    userName: text('userName'),
    expiresAt: text('expiresAt').notNull(),
  },
  (t) => [
    index('password_token_ix_userId').on(t.userId),
    index('password_token_ix_userName').on(t.userName),
  ],
)

// The tokens of agent access links, each acting as the user who made it, reading
// or writing, until it expires, and the link that shows it, for a while
// (AgentTokenStore). A row keeps the token's and the link's SHA-256. linkKey, with
// the link's code, which only the link holds, makes the token, and goes once the
// link has stopped showing it.
export const agentToken = sqliteTable(
  'agent_token',
  {
    id: text('id').primaryKey(),
    tokenHash: text('tokenHash').notNull().unique(),
    userId: text('userId').notNull(),
    scope: text('scope', { enum: ['read', 'write'] }).notNull(),
    // what the log calls the agent
    name: text('name').notNull(),
    createdAt: text('createdAt').notNull(),
    expiresAt: text('expiresAt').notNull(),
    linkHash: text('linkHash').notNull().unique(),
    linkKey: text('linkKey'),
    linkExpiresAt: text('linkExpiresAt').notNull(),
  },
  (t) => [index('agent_token_ix_userId').on(t.userId)],
)

export const derivedSchema = { authtoken, backupState, passwordToken, agentToken }

export type DerivedSchema = typeof derivedSchema
