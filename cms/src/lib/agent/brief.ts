import type { AgentScope } from '../../services/AgentTokenStore.ts'

// What an agent access link shows: markdown, for the agent to read with whatever
// it fetches pages with, saying what it has been let into, how to reach the MCP
// server and upload files, how the content is shaped, and the token.
//
// The token comes below the opening lines: a chat that previews a pasted link shows
// its first lines, and those say what the page is and when it stops showing the
// token, not the token.
export function agentBrief(brief: {
  baseUrl: string
  token: string
  name: string
  scope: AgentScope
  expiresAt: string
  linkExpiresAt: string
  languages: string[]
  defaultLanguage: string
}): string {
  const { baseUrl, token } = brief
  const mcpUrl = `${baseUrl}/manage/mcp`
  const writes = brief.scope === 'write'
  const lines: string[] = []
  const p = (...text: string[]) => lines.push(...text)

  p(
    '# BananaCMS: access for an agent',
    '',
    `This page stops showing the token at ${brief.linkExpiresAt}, five minutes after it was made: write down the token, and whatever else you need from here, now. The token works until ${brief.expiresAt}.`,
    '',
    `Somebody has let you into the BananaCMS site at ${baseUrl} to ${
      writes
        ? 'read and change its posts, pages, categories and tags, and upload files for them'
        : 'read its posts, pages, categories and tags'
    }.`,
    '',
    '## Reaching it',
    '',
    `The site's tools are on an MCP server at ${mcpUrl}, over HTTP, with the token in an \`Authorization: Bearer\` header. There are two ways to use them.`,
    '',
    "- **From here, now:** send it JSON-RPC 2.0 requests with POST. `tools/list` lists the tools, each with the JSON Schema of the arguments it takes; `tools/call` calls one. Each answer is JSON, and a tool's result is its `content[0].text`, itself JSON. Start with `site_info`.",
    `- **As tools of your own:** in Claude Code, \`claude mcp add --transport http bananacms ${mcpUrl} --header "Authorization: Bearer $TOKEN"\`, and the tools are there from the next session. Another client takes the same address and header.`,
    '',
    '```sh',
    `export TOKEN=${token}`,
    '',
    `curl -sS ${mcpUrl} -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \\`,
    `  -d '{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}'`,
    '',
    `curl -sS ${mcpUrl} -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \\`,
    `  -d '{"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "list_posts", "arguments": {"limit": 10}}}'`,
    '```',
    '',
    '## The content',
    '',
    "- **Posts** are each in one **category**, with any number of **tags**. **Pages** are content the site's templates find by a key, like `about`.",
    `- Names and texts are in each of the site's languages, by language code: ${brief.languages.map((l) => `\`${l}\``).join(', ')}. The default one, \`${brief.defaultLanguage}\`, is the entity's own and required; another left out shows the default's.`,
    '- Content is in **blocks**, each with a `key` the templates find it by: `text` (plain, markdown or html, in each language), `image` (an uploaded image, with alt text in each language), `asset` (an uploaded file), `meta` (text for the templates, in no language) and `group` (blocks together). Each can have **attributes**, keys with texts for the templates, as an entity can.',
    '',
    '```json',
    JSON.stringify(
      [
        {
          type: 'text',
          key: 'body',
          contentType: 'markdown',
          translations: { [brief.defaultLanguage]: 'Hello, **world**' },
        },
        {
          type: 'image',
          key: 'cover',
          assetId: '<the id an upload answers with>',
          alt: { [brief.defaultLanguage]: 'The harbour at dawn' },
        },
      ],
      null,
      2,
    ),
    '```',
  )
  if (writes) {
    p(
      '',
      '## Changing it',
      '',
      '- An update changes the fields it gives and keeps the rest. Blocks, attributes and tags given replace all of them: get the entity, change what it has, and send it all back. Each answers with the entity as it is now.',
      '- A **published** post is on the site at once, for anybody. Make a draft unless you are asked to publish, so that somebody can look at it in the admin first.',
      "- Deleting a post, a page or a tag can't be undone. A category with posts can't be deleted.",
      '',
      '## Uploading a file',
      '',
      "POST the file itself as the body, with its type as `Content-Type`, and its name in `?filename=`. The answer's `id` is the image or asset block's `assetId`.",
      '',
      '```sh',
      `curl -sS "${baseUrl}/manage/upload?filename=harbour.jpg" -H "Authorization: Bearer $TOKEN" \\`,
      `  -H 'Content-Type: image/jpeg' --data-binary @harbour.jpg`,
      '```',
    )
  }
  p(
    '',
    '## The token',
    '',
    '**DO NOT REMOVE THE TOKEN, IT WILL EXPIRE ITSELF.** Keep it, and any copy of it you wrote down, for as long as it works: whoever let you in may ask for more within its time, and this page shows it no more.',
    '',
    `It works until ${brief.expiresAt}, and whoever made the link may give it more time: keep using it until a request answers 401, and then ask for a new link. The site's log names each request it makes ${brief.name}.`,
    '',
    '```',
    token,
    '```',
    '',
  )
  return lines.join('\n')
}
