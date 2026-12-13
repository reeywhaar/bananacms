import type { Agent } from '../../framework/context.ts'
import { ApiError } from '../api/error.ts'
import type { Logger } from '../logger/Logger.ts'
import { errorFields } from '../logger/Logger.ts'
import { TOOLS, toolsFor, type ToolEnv } from './tools.ts'

// The agents' MCP server, over HTTP as the Streamable HTTP transport has it, in its
// simplest form: each POST carries a JSON-RPC message, or a batch of them, and the
// answer is JSON, with no event streams and no sessions. It lists and calls the
// tools (tools.ts) that the agent's token may use.

// the protocol versions it speaks, the latest first: it answers an initialize with
// the client's when it's one of these, and with the latest when it isn't
export const MCP_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

const SERVER_INFO = { name: 'bananacms', title: 'BananaCMS', version: '1' }

// what a client tells its model of the server as it connects
export const MCP_INSTRUCTIONS = [
  "The site's posts, pages, categories and tags, to read and, with a token that writes, to change.",
  'Names and texts are in each of the site\'s languages, by language code, like {"en": "…"}; site_info lists them, and the default language\'s text is required.',
  'Content is in blocks: text, image, asset (a file), meta (text for the templates) and group (blocks together). An image or a file is uploaded first, as site_info says, and its block takes the id the upload answers with.',
  'An update changes the fields it gives and keeps the rest. Blocks, attributes and tags given replace all of them: get the entity, change what it has, and send it all.',
  'A published post is on the site at once: make a draft unless asked to publish.',
].join('\n')

type JsonRpcId = string | number | null
type Message = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown }

export type McpCall = { env: ToolEnv; agent: Agent; log: Logger }

// Answers a request to the MCP endpoint
export async function answerMcp(call: McpCall, request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { allow: 'POST' } })
  }
  let body: unknown
  try {
    body = JSON.parse(await request.text())
  } catch {
    return json(error(null, -32700, 'The body is not JSON'), 400)
  }
  if (Array.isArray(body)) {
    const answers: unknown[] = []
    for (const message of body) {
      const answer = await answerMessage(call, message)
      if (answer) answers.push(answer)
    }
    return answers.length > 0 ? json(answers) : new Response(null, { status: 202 })
  }
  const answer = await answerMessage(call, body)
  return answer ? json(answer) : new Response(null, { status: 202 })
}

// The answer to one message, or undefined for a notification, or a client's answer
// to a request, which this server never makes
async function answerMessage(call: McpCall, message: unknown): Promise<object | undefined> {
  if (!isObject(message)) return error(null, -32600, 'A message is a JSON-RPC 2.0 object')
  const { method, params } = message as Message
  const notification = !('id' in message)
  const id = jsonRpcId((message as Message).id)
  if (message.jsonrpc !== '2.0' || typeof method !== 'string') {
    if (notification) return undefined
    return error(id, -32600, 'A message is a JSON-RPC 2.0 request, with jsonrpc "2.0" and a method')
  }
  if (notification) return undefined

  switch (method) {
    case 'initialize':
      return result(id, initialize(params))
    case 'ping':
      return result(id, {})
    case 'tools/list':
      return result(id, {
        tools: toolsFor(call.agent.scope).map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: {
            title: t.title,
            readOnlyHint: t.scope === 'read',
            destructiveHint: t.destructive ?? false,
          },
        })),
      })
    case 'tools/call':
      return callTool(call, id, params)
    default:
      return error(id, -32601, `There's no method ${method}`)
  }
}

function initialize(params: unknown) {
  const asked = isObject(params) ? params.protocolVersion : undefined
  return {
    protocolVersion:
      typeof asked === 'string' && MCP_PROTOCOL_VERSIONS.includes(asked)
        ? asked
        : MCP_PROTOCOL_VERSIONS[0],
    capabilities: { tools: { listChanged: false } },
    serverInfo: SERVER_INFO,
    instructions: MCP_INSTRUCTIONS,
  }
}

// Runs a tool. A tool that fails answers with its error as the tool's result, for
// the model to read; one that isn't there, or arguments that aren't an object, are
// the protocol's errors.
async function callTool(call: McpCall, id: JsonRpcId, params: unknown): Promise<object> {
  if (!isObject(params) || typeof params.name !== 'string') {
    return error(id, -32602, "tools/call takes the tool's `name`, and its `arguments`")
  }
  const name = params.name
  const tool = TOOLS.find((t) => t.name === name)
  if (!tool) return error(id, -32602, `There's no tool ${name}`)
  const log = call.log.child('Tool', { tool: name })
  if (tool.scope === 'write' && call.agent.scope !== 'write') {
    log.warn('refused', { reason: 'readOnlyToken' })
    return result(id, failure(`This token reads only, and ${name} writes`))
  }
  const args = params.arguments ?? {}
  if (!isObject(args)) return error(id, -32602, "A tool's `arguments` are an object")
  const input = tool.input.try(args)
  if (!input.ok) {
    log.info('invalid', { message: input.message })
    return result(id, failure(`The arguments aren't what ${name} takes: ${input.message}`))
  }
  try {
    const output = await tool.run(call.env, input.value as never)
    log.info('called')
    return result(id, { content: [{ type: 'text', text: JSON.stringify(output, null, 2) }] })
  } catch (e) {
    if (e instanceof ApiError && e.exposed) {
      log.info('failed', { status: e.status, message: e.message })
      return result(id, failure(e.message))
    }
    log.error('failed', errorFields(e))
    return result(id, failure(`${name} failed on the server, whose log has why`))
  }
}

const failure = (text: string) => ({ content: [{ type: 'text', text }], isError: true })

const result = (id: JsonRpcId, value: unknown) => ({ jsonrpc: '2.0', id, result: value })

const error = (id: JsonRpcId, code: number, message: string) => ({
  jsonrpc: '2.0',
  id,
  error: { code, message },
})

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const jsonRpcId = (id: unknown): JsonRpcId =>
  typeof id === 'string' || typeof id === 'number' ? id : null
