import {
  getDb,
  getDerivedDb,
  getLogger,
  getRequest,
  getUrl,
  setAgent,
  type Agent,
  type Context,
} from '../../framework/context.ts'
import { MAX_BODY_BYTES, payloadTooLarge } from '../../framework/body_limit.ts'
import type { Middleware } from '../../framework/middleware.ts'
import { MANAGE_PATH } from '../../framework/request.ts'
import { AgentTokenStore } from '../../services/AgentTokenStore.ts'
import { filenameError } from '../filename.ts'
import { getAssetUrl } from '../getAssetUrl.ts'
import { saveAsset } from '../saveAsset.ts'
import { serverUrl } from '../serverUrl.ts'
import { agentBrief } from './brief.ts'
import { siteLocales } from './content.ts'
import { answerMcp } from './mcp.ts'

// The agents' endpoints, under /manage but outside the admin, which needs a session:
// the MCP server and the upload, which take an agent access link's token, and the
// page a link opens.
export const AGENT_PATHS = {
  mcp: `${MANAGE_PATH}/mcp`,
  upload: `${MANAGE_PATH}/upload`,
  link: `${MANAGE_PATH}/agent-access/`,
}

// Answers the agents' endpoints, before the admin's gate (manageGate) would send a
// request without a session to the login page.
export const agentEndpoints: Middleware = async (ctx, next) => {
  const path = getUrl(ctx).pathname.replace(/\/+$/, '')
  if (path === AGENT_PATHS.mcp) {
    return asAgent(ctx, (agent) =>
      answerMcp(
        {
          env: { db: getDb(ctx), baseUrl: siteOrigin(ctx) },
          agent,
          log: getLogger(ctx).child('Mcp'),
        },
        getRequest(ctx),
      ),
    )
  }
  if (path === AGENT_PATHS.upload) return asAgent(ctx, (agent) => upload(ctx, agent))
  if (path.startsWith(AGENT_PATHS.link)) return linkPage(ctx, path.slice(AGENT_PATHS.link.length))
  return next()
}

// the site's address, which links and the brief are on: SERVER_URL, or else the
// request's own
export function siteOrigin(ctx: Context): string {
  return (serverUrl() ?? getUrl(ctx)).origin
}

// Runs `answer` as the agent whose token the request carries in its Authorization
// header, which is in ctx from then (getAgent), so the body may be as large as a
// signed-in user's. Without a token that works, it's a 401.
async function asAgent(
  ctx: Context,
  answer: (agent: Agent) => Promise<Response>,
): Promise<Response> {
  const request = getRequest(ctx)
  const log = getLogger(ctx).child('Agent')
  if (!sameSite(ctx, request.headers.get('origin'))) {
    log.warn('refused', { reason: 'otherOrigin' })
    return jsonError(403, 'This endpoint takes requests from agents, not from other sites')
  }
  const header = request.headers.get('authorization') ?? ''
  const bearer = /^Bearer\s+(\S+)\s*$/i.exec(header)?.[1]
  const token = bearer
    ? await new AgentTokenStore(getDerivedDb(ctx)).authenticate(bearer)
    : undefined
  if (!token) {
    log.warn('refused', { reason: header ? 'invalidToken' : 'noToken' })
    return jsonError(
      401,
      header
        ? "The token doesn't work: it has expired or been revoked. Ask for a new agent access link."
        : 'Send an agent access link\'s token, as "Authorization: Bearer <token>"',
      { 'www-authenticate': 'Bearer' },
    )
  }
  const agent: Agent = {
    tokenId: token.id,
    name: token.name,
    userId: token.userId,
    scope: token.scope,
  }
  setAgent(ctx, agent)
  getLogger(ctx).set({ auth: { type: 'agent', id: agent.userId, agent: agent.name } })
  return answer(agent)
}

// A file, sent as the body itself with its type as Content-Type, as a new asset
async function upload(ctx: Context, agent: Agent): Promise<Response> {
  const request = getRequest(ctx)
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { allow: 'POST' } })
  }
  if (agent.scope !== 'write') return jsonError(403, 'This token reads only, and an upload writes')
  const mime = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (!mime || mime.startsWith('multipart/') || mime === 'application/x-www-form-urlencoded') {
    return jsonError(
      415,
      'Send the file itself as the body, with its type as Content-Type, like image/jpeg',
    )
  }
  const filename = (getUrl(ctx).searchParams.get('filename') ?? '').trim() || 'upload'
  const nameError = filenameError(filename)
  if (nameError) return jsonError(400, nameError)
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES.signedIn) {
    return payloadTooLarge()
  }

  let data: Buffer
  try {
    data = Buffer.from(await request.arrayBuffer())
  } catch {
    // the read stops at the body's limit (body_limit.ts)
    return payloadTooLarge()
  }
  if (data.length === 0) return jsonError(400, 'The body is empty: it is the file')
  const id = await saveAsset(getDb(ctx), { data, mime, filename })
  getLogger(ctx).child('Agent').info('upload', { assetId: id, mime, bytes: data.length })
  return new Response(
    JSON.stringify({
      id,
      filename,
      mime,
      size: data.length,
      url: siteOrigin(ctx) + getAssetUrl(id),
    }),
    { status: 201, headers: { 'content-type': 'application/json' } },
  )
}

// What a link opens, with no sign-in: the brief, with the token, while the link
// shows it. Plain text, which a browser shows as it is, so the link can be looked
// at before it's handed over, and kept out of caches, indexes and referrers.
async function linkPage(ctx: Context, code: string): Promise<Response> {
  const request = getRequest(ctx)
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } })
  }
  const headers = {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-robots-tag': 'noindex',
    'referrer-policy': 'no-referrer',
  }
  const log = getLogger(ctx).child('Agent')
  const opened = code ? await new AgentTokenStore(getDerivedDb(ctx)).openLink(code) : undefined
  if (!opened) {
    log.warn('link.refused')
    return new Response(
      "This agent access link has stopped showing its token, or was never one of this site's. Ask whoever sent it for a new one.\n",
      { status: 404, headers },
    )
  }
  log.info('link.opened', { agent: opened.name })
  const locales = siteLocales()
  const body = agentBrief({
    baseUrl: siteOrigin(ctx),
    token: opened.token,
    name: opened.name,
    scope: opened.scope,
    expiresAt: opened.expiresAt,
    linkExpiresAt: opened.linkExpiresAt,
    languages: locales.all,
    defaultLanguage: locales.default,
  })
  return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers })
}

// whether a request's Origin, which a browser sends, is the site's: an agent sends none
function sameSite(ctx: Context, origin: string | null): boolean {
  if (!origin) return true
  try {
    const host = new URL(origin).host
    return host === getUrl(ctx).host || host === serverUrl()?.host
  } catch {
    return false
  }
}

const jsonError = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
