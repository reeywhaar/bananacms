# Agent access

An AI agent works on a site's content through a link: a signed-in user makes it in the admin, pastes it into the agent, and the page it opens tells the agent what the site is, how to reach it, and the token to do it with. The agent then reads, or reads and writes, the posts, pages, categories and tags through an MCP server, as the user who made the link.

## The link and its token

**Agents** in the admin's bar makes a link, asking only whether the agent reads, or reads and writes. The same dialog lists the agents that have access, each with its time left, **+30 min** and **Revoke**.

- The link, `/manage/agent-access/<code>`, shows its token for 5 minutes: long enough to paste it and for the agent to read it, and short enough that the link in a chat's history or a proxy's log shows nothing by the time anybody else looks. It needs no sign-in, and answers in plain text, which a browser shows as it is, kept out of caches and indexes.
- The token works for 30 minutes from when the link was made. **+30 min** gives it as much again, up to a day from the moment it's pressed. Once it has expired it's deleted.
- The token acts as the user who made the link, for the agent's endpoints only: it isn't a session, so the admin's pages and server actions don't take it. A recovery link that sets a user's password revokes their agents' tokens, as it ends their sessions.
- The log names each agent, like `agent-3f9a1c`, on every request it makes.

The tokens are in `derived.db`'s `agent_token` table (`AgentTokenStore`), which keeps the SHA-256 of each token and of its link's code, and a key that makes the token from the code until the link stops showing it. A copy of `derived.db`, like the one in a backup, holds no token that works.

The link and the brief are on `SERVER_URL` when it's set, and on the address the admin is open at when it isn't.

## The MCP server

`POST /manage/mcp`, with the token as `Authorization: Bearer <token>`, takes JSON-RPC 2.0 as MCP's Streamable HTTP transport has it, in its simplest form: each request is a message or a batch, each answer is JSON, and there are no event streams or sessions. It speaks `initialize`, `ping`, `tools/list` and `tools/call` (`lib/agent/mcp.ts`). So an agent handed the link calls it with `curl` there and then, and a client set up with it, like Claude Code with `claude mcp add --transport http`, has its tools as its own.

The tools (`lib/agent/tools.ts`) are `site_info`, `list_*` and `get_*` for posts, categories, tags and pages, and `get_asset`, and with a token that writes, `create_*`, `update_*` and `delete_*` for each. A token that reads sees only the tools that read.

- An entity comes with its name in each of the site's languages, `{"en": "…", "ru": "…"}`, and its attributes and blocks in the blocks-JSON of the admin's JSON editor, each block with its text in each language (`lib/agent/content.ts`).
- A write builds the payload the admin's editor saves, with everything the entity has and what the agent changed, and goes through the same writes as the admin's actions (`lib/entity_writes.ts`). An update changes the fields it gives and keeps the rest; blocks, attributes and tags given replace all of them.
- A write is checked before it's made: its languages are the site's, a post's category and tags are there, and each block's asset is there, an image block's being an image.
- `delete_category` keeps a category that has posts, which deleting would delete too.
- A tool that fails answers with its error as its result, for the model to read.

## Uploading

`POST /manage/upload?filename=<name>`, with a token that writes, takes the file itself as the body, with its type as `Content-Type`, and answers `201` with its `id`, which an image or asset block takes as its `assetId`. Images and audio are measured as the admin's uploads are (`lib/saveAsset.ts`).

A file that no block shows is deleted by the next save of any entity's blocks, once it's a day old: an upload comes before the save of the entity that shows it, and another entity's save may come in between.
