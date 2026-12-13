import { createMigration } from './migration.ts'

// agent_token, in derived.db: the tokens of agent access links, and the links
// that show them (AgentTokenStore).
export default createMigration({
  async up(_tx, derivedClient) {
    await derivedClient.executeMultiple(`
CREATE TABLE IF NOT EXISTS agent_token (
  id            TEXT PRIMARY KEY,
  tokenHash     TEXT NOT NULL UNIQUE,
  userId        TEXT NOT NULL,
  scope         TEXT NOT NULL CHECK (scope IN ('read', 'write')),
  name          TEXT NOT NULL,
  createdAt     TEXT NOT NULL,
  expiresAt     TEXT NOT NULL,
  linkHash      TEXT NOT NULL UNIQUE,
  linkKey       TEXT,
  linkExpiresAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_token_ix_userId ON agent_token (userId);
    `)
  },

  async down(_tx, derivedClient) {
    await derivedClient.executeMultiple(`
DROP INDEX IF EXISTS agent_token_ix_userId;
DROP TABLE IF EXISTS agent_token;
    `)
  },
})
