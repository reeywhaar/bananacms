'use server'

import { getDerivedDb, getLogger } from '#cms/framework/context.ts'
import { AGENT_PATHS, siteOrigin } from '#cms/lib/agent/endpoints.ts'
import { adminAction } from '#cms/lib/adminAction.ts'
import { ApiError } from '#cms/lib/api/error.ts'
import { requireAuth } from '#cms/lib/auth.ts'
import { AgentTokenStore, type AgentScope, type AgentToken } from '#cms/services/AgentTokenStore.ts'

// an agent's token as the admin shows it
export type AgentTokenView = Pick<
  AgentToken,
  'id' | 'name' | 'scope' | 'expiresAt' | 'linkExpiresAt'
>

const view = ({ id, name, scope, expiresAt, linkExpiresAt }: AgentToken): AgentTokenView => ({
  id,
  name,
  scope,
  expiresAt,
  linkExpiresAt,
})

// the signed-in user's agents whose tokens work
export const listAgentTokens = adminAction(async (ctx): Promise<AgentTokenView[]> => {
  const tokens = await new AgentTokenStore(getDerivedDb(ctx)).listForUser(requireAuth(ctx).user.id)
  return tokens.map(view)
})

// A new agent access link: the page it opens shows a new token, acting as the
// signed-in user, reading or writing
export const createAgentLink = adminAction(
  async (ctx, scope: AgentScope): Promise<{ url: string; token: AgentTokenView }> => {
    if (scope !== 'read' && scope !== 'write') {
      throw new ApiError('An agent reads, or reads and writes').expose().withStatus(400)
    }
    const { user } = requireAuth(ctx)
    const issued = await new AgentTokenStore(getDerivedDb(ctx)).issue(user.id, scope)
    getLogger(ctx)
      .child('Agent')
      .info('link.issued', { agent: issued.name, scope, userId: user.id })
    return { url: `${siteOrigin(ctx)}${AGENT_PATHS.link}${issued.code}`, token: view(issued) }
  },
)

// Half an hour more for one of the signed-in user's agents
export const extendAgentToken = adminAction(async (ctx, id: string): Promise<AgentTokenView> => {
  const { user } = requireAuth(ctx)
  const token = await new AgentTokenStore(getDerivedDb(ctx)).extend(user.id, String(id))
  if (!token) throw new ApiError("That agent's token has stopped working").expose().withStatus(404)
  getLogger(ctx)
    .child('Agent')
    .info('token.extended', { agent: token.name, until: token.expiresAt })
  return view(token)
})

// Ends one of the signed-in user's agents' access at once
export const revokeAgentToken = adminAction(async (ctx, id: string): Promise<void> => {
  const { user } = requireAuth(ctx)
  const revoked = await new AgentTokenStore(getDerivedDb(ctx)).revoke(user.id, String(id))
  getLogger(ctx)
    .child('Agent')
    .info('token.revoked', { tokenId: String(id), revoked })
})
