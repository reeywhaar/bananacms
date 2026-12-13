import { valita } from '../../utils/valita.ts'
import {
  serializedAttributeSchema,
  serializedBlockSchema,
  type SerializedAttribute,
  type SerializedBlock,
} from '../blocks/declarations.ts'
import type { Db } from '../db/client.ts'
import type { AgentScope } from '../../services/AgentTokenStore.ts'
import * as content from './content.ts'

// What a tool runs with: the site's database, and its address, for the links it answers with
export type ToolEnv = { db: Db; baseUrl: string }

// An MCP tool: what tools/list says of it, the arguments it takes, checked with
// `input`, and what it does with them. A read token sees the tools that read, and
// a write token all of them.
export type Tool = {
  name: string
  title: string
  description: string
  scope: AgentScope
  // removes or deletes something, for the client to ask its user first
  destructive?: boolean
  inputSchema: Record<string, unknown>
  input: valita.Type<unknown>
  run: (env: ToolEnv, input: never) => Promise<unknown>
}

const tool = <T>(definition: {
  name: string
  title: string
  description: string
  scope: AgentScope
  destructive?: boolean
  inputSchema: Record<string, unknown>
  input: valita.Type<T>
  run: (env: ToolEnv, input: T) => Promise<unknown>
}): Tool => definition as Tool

// ─── Schemas ─────────────────────────────────────────────────────────────────

const localizedSchema = (what: string) => ({
  type: 'object',
  description: `${what} in each language, by language code, like {"en": "…"}. The site's default language's is required; site_info lists the languages.`,
  additionalProperties: { type: 'string' },
})

const referenceSchema = (what: string) => ({
  type: 'string',
  description: `the ${what}'s id, or its shortid`,
})

const BLOCK_KEY = {
  type: 'string',
  description:
    'what the site\'s templates find the block by, like "intro" or "gallery"; it may repeat, and may be empty',
}

const ATTRIBUTES = { type: 'array', items: { $ref: '#/$defs/attribute' } }

const block = (type: string, description: string, properties: Record<string, unknown>) => ({
  type: 'object',
  description,
  properties: { type: { const: type }, key: BLOCK_KEY, ...properties, attributes: ATTRIBUTES },
  required: ['type', 'key', ...Object.keys(properties).filter((name) => name !== 'contentType')],
  additionalProperties: false,
})

// the blocks-JSON of the admin's JSON editor
const DEFS = {
  attribute: {
    type: 'object',
    description:
      'A key and its text: a plain one with `text`, or one in each language with "translatable": true and `translations`',
    properties: {
      key: { type: 'string' },
      text: { type: 'string' },
      translatable: { type: 'boolean' },
      translations: { type: 'object', additionalProperties: { type: 'string' } },
    },
    required: ['key'],
    additionalProperties: false,
  },
  block: {
    oneOf: [
      block('text', 'Text, in each language', {
        contentType: { enum: ['plain', 'markdown', 'html'], description: 'plain unless given' },
        translations: localizedSchema('The text'),
      }),
      block('image', 'An uploaded image, with its alt text in each language', {
        assetId: { type: 'string', description: "the upload's id" },
        alt: localizedSchema('The alt text'),
      }),
      block('asset', 'An uploaded file, like a PDF or a track, for the site to link or play', {
        assetId: { type: 'string', description: "the upload's id" },
      }),
      block('meta', 'Text for the templates, in no language, like a JSON setting or a URL', {
        text: { type: 'string' },
      }),
      block('group', 'Blocks together, like the slides of a gallery', {
        blocks: { type: 'array', items: { $ref: '#/$defs/block' } },
      }),
    ],
  },
}

const ATTRIBUTES_FIELD = {
  ...ATTRIBUTES,
  description:
    'The attributes: keys with texts for the templates. Given, they replace all the attributes.',
}

const BLOCKS_FIELD = {
  type: 'array',
  items: { $ref: '#/$defs/block' },
  description:
    'The blocks, in order. Given, they replace all the blocks: to change one, get the entity, change its blocks, and send them all.',
}

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
  ...(JSON.stringify(properties).includes('#/$defs/') ? { $defs: DEFS } : {}),
})

const status = valita.union(valita.literal('published'), valita.literal('draft'))
const localized = valita.record(valita.string())
const attributes = valita.array(serializedAttributeSchema) as valita.Type<SerializedAttribute[]>
const blocks = valita.array(serializedBlockSchema) as valita.Type<SerializedBlock[]>
const STATUS_SCHEMA = {
  enum: ['draft', 'published'],
  description: 'published is on the site at once; a draft only in the admin',
}

const byId = (what: string) => ({
  inputSchema: object({ id: referenceSchema(what) }, ['id']),
  input: valita.object({ id: valita.string() }),
})

const contentFields = {
  name: valita.record(valita.string()).optional(),
  attributes: attributes.optional(),
  blocks: blocks.optional(),
}

// ─── Tools ───────────────────────────────────────────────────────────────────

export const TOOLS: Tool[] = [
  tool({
    name: 'site_info',
    title: 'Site info',
    description:
      "The site's languages, the default one first, how many posts, pages, categories and tags it has, and how to upload a file for a block.",
    scope: 'read',
    inputSchema: object({}),
    input: valita.object({}),
    run: async ({ db, baseUrl }) => ({
      ...(await content.siteInfo(db)),
      upload: {
        url: `${baseUrl}/manage/upload?filename=<name>`,
        how: "POST the file itself as the body, with its type as Content-Type, like image/jpeg, and the token as for this server. It answers with the file's id, for an image or asset block's assetId. A token that writes only.",
      },
    }),
  }),

  // posts
  tool({
    name: 'list_posts',
    title: 'List posts',
    description:
      'Posts, in the order the admin lists them, with their id, name, slug, status and category, but not their content: get_post has that. `total` is how many match, whatever the limit.',
    scope: 'read',
    inputSchema: object({
      category: referenceSchema('category'),
      tag: referenceSchema('tag'),
      status: STATUS_SCHEMA,
      search: { type: 'string', description: 'words in the name or text, in any language' },
      limit: { type: 'integer', minimum: 1, maximum: 100, description: '50 unless given' },
      offset: { type: 'integer', minimum: 0 },
    }),
    input: valita.object({
      category: valita.string().optional(),
      tag: valita.string().optional(),
      status: status.optional(),
      search: valita.string().optional(),
      limit: valita
        .number()
        .assert((n) => Number.isInteger(n) && n >= 1 && n <= 100, 'limit is from 1 to 100')
        .optional(),
      offset: valita
        .number()
        .assert((n) => Number.isInteger(n) && n >= 0, 'offset is 0 or more')
        .optional(),
    }),
    run: ({ db }, { limit, offset, ...filters }) =>
      content.listPosts(db, { ...filters, limit: limit ?? 50, offset: offset ?? 0 }),
  }),
  tool({
    name: 'get_post',
    title: 'Get a post',
    description:
      'A post, with its name in each language, slug, status, category, tags, attributes and blocks.',
    scope: 'read',
    ...byId('post'),
    run: ({ db }, { id }) => content.getPost(db, id),
  }),
  tool({
    name: 'create_post',
    title: 'Create a post',
    description:
      'A new post in a category, a draft unless `status` says published. Answers with the post as get_post does.',
    scope: 'write',
    inputSchema: object(
      {
        name: localizedSchema('The name'),
        slug: { type: 'string', description: "the post's part of its URL, like my-first-post" },
        category: referenceSchema('category'),
        status: STATUS_SCHEMA,
        tags: { type: 'array', items: referenceSchema('tag') },
        attributes: ATTRIBUTES_FIELD,
        blocks: BLOCKS_FIELD,
      },
      ['name', 'slug', 'category'],
    ),
    input: valita.object({
      ...contentFields,
      name: localized,
      slug: valita.string(),
      category: valita.string(),
      status: status.optional(),
      tags: valita.array(valita.string()).optional(),
    }),
    run: ({ db }, input) => content.createPost(db, input),
  }),
  tool({
    name: 'update_post',
    title: 'Update a post',
    description:
      'Changes what it gives of a post and keeps the rest: each field given replaces that field, the name in every language, and all the tags, attributes or blocks. Answers with the post as get_post does.',
    scope: 'write',
    inputSchema: object(
      {
        id: referenceSchema('post'),
        name: localizedSchema('The name'),
        slug: { type: 'string' },
        category: referenceSchema('category'),
        status: STATUS_SCHEMA,
        tags: { type: 'array', items: referenceSchema('tag'), description: 'all the tags' },
        attributes: ATTRIBUTES_FIELD,
        blocks: BLOCKS_FIELD,
      },
      ['id'],
    ),
    input: valita.object({
      ...contentFields,
      id: valita.string(),
      slug: valita.string().optional(),
      category: valita.string().optional(),
      status: status.optional(),
      tags: valita.array(valita.string()).optional(),
    }),
    run: ({ db }, { id, ...input }) => content.updatePost(db, id, input),
  }),
  tool({
    name: 'delete_post',
    title: 'Delete a post',
    description: 'Deletes a post, which goes from the site at once.',
    scope: 'write',
    destructive: true,
    ...byId('post'),
    run: ({ db }, { id }) => content.deletePost(db, id),
  }),

  // categories
  tool({
    name: 'list_categories',
    title: 'List categories',
    description: 'The categories, with how many posts each has.',
    scope: 'read',
    inputSchema: object({}),
    input: valita.object({}),
    run: ({ db }) => content.listCategories(db),
  }),
  tool({
    name: 'get_category',
    title: 'Get a category',
    description: 'A category, with its name in each language, slug, attributes and blocks.',
    scope: 'read',
    ...byId('category'),
    run: ({ db }, { id }) => content.getCategory(db, id),
  }),
  tool({
    name: 'create_category',
    title: 'Create a category',
    description: 'A new category. Answers with it as get_category does.',
    scope: 'write',
    inputSchema: object(
      {
        name: localizedSchema('The name'),
        slug: { type: 'string' },
        attributes: ATTRIBUTES_FIELD,
        blocks: BLOCKS_FIELD,
      },
      ['name', 'slug'],
    ),
    input: valita.object({ ...contentFields, name: localized, slug: valita.string() }),
    run: ({ db }, input) => content.createCategory(db, input),
  }),
  tool({
    name: 'update_category',
    title: 'Update a category',
    description:
      'Changes what it gives of a category and keeps the rest, each field given replacing that field. Answers with it as get_category does.',
    scope: 'write',
    inputSchema: object(
      {
        id: referenceSchema('category'),
        name: localizedSchema('The name'),
        slug: { type: 'string' },
        attributes: ATTRIBUTES_FIELD,
        blocks: BLOCKS_FIELD,
      },
      ['id'],
    ),
    input: valita.object({
      ...contentFields,
      id: valita.string(),
      slug: valita.string().optional(),
    }),
    run: ({ db }, { id, ...input }) => content.updateCategory(db, id, input),
  }),
  tool({
    name: 'delete_category',
    title: 'Delete a category',
    description:
      'Deletes a category that has no posts. One with posts stays: move its posts to another category, or delete them, first.',
    scope: 'write',
    destructive: true,
    ...byId('category'),
    run: ({ db }, { id }) => content.deleteCategory(db, id),
  }),

  // tags
  tool({
    name: 'list_tags',
    title: 'List tags',
    description: 'The tags, with how many posts each is on.',
    scope: 'read',
    inputSchema: object({}),
    input: valita.object({}),
    run: ({ db }) => content.listTags(db),
  }),
  tool({
    name: 'get_tag',
    title: 'Get a tag',
    description: 'A tag, with its name in each language, slug, attributes and blocks.',
    scope: 'read',
    ...byId('tag'),
    run: ({ db }, { id }) => content.getTag(db, id),
  }),
  tool({
    name: 'create_tag',
    title: 'Create a tag',
    description: 'A new tag, for update_post to put on posts. Answers with it as get_tag does.',
    scope: 'write',
    inputSchema: object(
      {
        name: localizedSchema('The name'),
        slug: { type: 'string' },
        attributes: ATTRIBUTES_FIELD,
        blocks: BLOCKS_FIELD,
      },
      ['name', 'slug'],
    ),
    input: valita.object({ ...contentFields, name: localized, slug: valita.string() }),
    run: ({ db }, input) => content.createTag(db, input),
  }),
  tool({
    name: 'update_tag',
    title: 'Update a tag',
    description:
      'Changes what it gives of a tag and keeps the rest, each field given replacing that field. Answers with it as get_tag does.',
    scope: 'write',
    inputSchema: object(
      {
        id: referenceSchema('tag'),
        name: localizedSchema('The name'),
        slug: { type: 'string' },
        attributes: ATTRIBUTES_FIELD,
        blocks: BLOCKS_FIELD,
      },
      ['id'],
    ),
    input: valita.object({
      ...contentFields,
      id: valita.string(),
      slug: valita.string().optional(),
    }),
    run: ({ db }, { id, ...input }) => content.updateTag(db, id, input),
  }),
  tool({
    name: 'delete_tag',
    title: 'Delete a tag',
    description: 'Deletes a tag, which goes from every post it was on.',
    scope: 'write',
    destructive: true,
    ...byId('tag'),
    run: ({ db }, { id }) => content.deleteTag(db, id),
  }),

  // pages
  tool({
    name: 'list_pages',
    title: 'List pages',
    description:
      "The pages: content the site's templates find by its key, like about or footer, rather than posts in a list.",
    scope: 'read',
    inputSchema: object({}),
    input: valita.object({}),
    run: ({ db }) => content.listPages(db),
  }),
  tool({
    name: 'get_page',
    title: 'Get a page',
    description: 'A page, with its key, attributes and blocks.',
    scope: 'read',
    inputSchema: object({ id: { type: 'string', description: "the page's id, or its key" } }, [
      'id',
    ]),
    input: valita.object({ id: valita.string() }),
    run: ({ db }, { id }) => content.getPage(db, id),
  }),
  tool({
    name: 'create_page',
    title: 'Create a page',
    description: 'A new page. Answers with it as get_page does.',
    scope: 'write',
    inputSchema: object(
      {
        key: { type: 'string', description: "what the site's templates find the page by" },
        attributes: ATTRIBUTES_FIELD,
        blocks: BLOCKS_FIELD,
      },
      ['key'],
    ),
    input: valita.object({
      key: valita.string(),
      attributes: attributes.optional(),
      blocks: blocks.optional(),
    }),
    run: ({ db }, input) => content.createPage(db, input),
  }),
  tool({
    name: 'update_page',
    title: 'Update a page',
    description:
      'Changes what it gives of a page and keeps the rest, each field given replacing that field. Answers with it as get_page does.',
    scope: 'write',
    inputSchema: object(
      {
        id: { type: 'string', description: "the page's id, or its key" },
        key: { type: 'string' },
        attributes: ATTRIBUTES_FIELD,
        blocks: BLOCKS_FIELD,
      },
      ['id'],
    ),
    input: valita.object({
      id: valita.string(),
      key: valita.string().optional(),
      attributes: attributes.optional(),
      blocks: blocks.optional(),
    }),
    run: ({ db }, { id, ...input }) => content.updatePage(db, id, input),
  }),
  tool({
    name: 'delete_page',
    title: 'Delete a page',
    description: 'Deletes a page, which goes from the site at once.',
    scope: 'write',
    destructive: true,
    inputSchema: object({ id: { type: 'string', description: "the page's id, or its key" } }, [
      'id',
    ]),
    input: valita.object({ id: valita.string() }),
    run: ({ db }, { id }) => content.deletePage(db, id),
  }),

  // assets
  tool({
    name: 'get_asset',
    title: 'Get an asset',
    description:
      "An uploaded file: its filename, type, size in bytes, what's measured from it, like an image's width and height, and its URL.",
    scope: 'read',
    inputSchema: object({ id: { type: 'string', description: "the asset's id" } }, ['id']),
    input: valita.object({ id: valita.string() }),
    run: async ({ db, baseUrl }, { id }) => {
      const { path, ...asset } = await content.getAsset(db, id)
      return { ...asset, url: baseUrl + path }
    },
  }),
]

// the tools a token with `scope` sees
export const toolsFor = (scope: AgentScope): Tool[] =>
  scope === 'write' ? TOOLS : TOOLS.filter((t) => t.scope === 'read')
