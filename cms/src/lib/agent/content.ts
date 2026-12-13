import { v7 } from 'uuid'
import { getSiteConfig } from '../../framework/site_config.ts'
import { ApiError } from '../api/error.ts'
import {
  serializeAttributeList,
  type BlockData,
  type SerializedAttribute,
  type SerializedBlock,
} from '../blocks/declarations.ts'
import type { Db } from '../db/client.ts'
import * as writes from '../entity_writes.ts'
import { getAssetUrl } from '../getAssetUrl.ts'
import {
  deserializeAttributes,
  deserializeData,
  serializeBlocks,
} from '../../screens/Manage/EntityEdit/BlockEditor/serialize.ts'
import { AssetStore } from '../../services/AssetStore.ts'
import { AttributeStore, type AttributeData } from '../../services/AttributeStore.ts'
import { BlockStore } from '../../services/BlockStore.ts'
import { CategoryStore, type CategoryData } from '../../services/CategoryStore.ts'
import { LocalizationStore, type Translations } from '../../services/LocalizationStore.ts'
import { PageStore, type PageData } from '../../services/PageStore.ts'
import { PostStore, type PostData } from '../../services/PostStore.ts'
import { TagStore, type TagData } from '../../services/TagStore.ts'

// The site's content as agents read and write it: an entity with its name in each
// language, and its attributes and blocks in the blocks-JSON form of the admin's
// JSON editor (serialize.ts), each with its text in each language. A write builds
// the payload the admin's editor saves: the entity's blocks, attributes and every
// translation of it, with what the agent changed.

// text in each of the site's languages, by language code
export type Localized = Record<string, string>

type Table = 'post' | 'page' | 'category' | 'tag'

// an entity's blocks, attributes and translations, as its editor has them: its
// name's in the other languages, and its blocks' and attributes'
type Content = { blocks: BlockData[]; attributes: AttributeData[]; translations: Translations }

const NO_CONTENT: Content = { blocks: [], attributes: [], translations: {} }

// What a write changes of an entity's content: each one given replaces what was there
export type ContentInput = {
  name?: Localized
  attributes?: SerializedAttribute[]
  blocks?: SerializedBlock[]
}

export type PostInput = ContentInput & {
  slug?: string
  status?: 'published' | 'draft'
  category?: string
  tags?: string[]
}

export type CategoryInput = ContentInput & { slug?: string }
export type TagInput = ContentInput & { slug?: string }
export type PageInput = Omit<ContentInput, 'name'> & { key?: string }

export type PostFilters = {
  category?: string
  tag?: string
  status?: 'published' | 'draft'
  search?: string
  limit: number
  offset: number
}

// the site's languages, and the default one, whose text is the entity's own
export function siteLocales(): { default: string; all: string[] } {
  const { locales } = getSiteConfig()
  return { default: locales.default, all: locales.locales.map((locale) => locale.code) }
}

export async function siteInfo(db: Db) {
  const [posts, pages, categories, tags] = await Promise.all([
    new PostStore(db).query().count(),
    new PageStore(db).query().count(),
    new CategoryStore(db).query().count(),
    new TagStore(db).query().count(),
  ])
  const locales = siteLocales()
  return {
    languages: locales.all,
    defaultLanguage: locales.default,
    counts: { posts, pages, categories, tags },
  }
}

// ─── Posts ───────────────────────────────────────────────────────────────────

export async function listPosts(db: Db, filters: PostFilters) {
  let query = new PostStore(db).query()
  if (filters.category)
    query = query.inCategory({ id: (await findCategory(db, filters.category)).id })
  if (filters.tag) query = query.withTag({ id: (await findTag(db, filters.tag)).id })
  if (filters.status) query = query.status(filters.status)
  if (filters.search) query = query.textSearch(filters.search)
  const [posts, total] = await Promise.all([
    query.limit(filters.limit).offset(filters.offset).all(),
    query.count(),
  ])
  return { total, posts: posts.map(postSummary) }
}

export async function getPost(db: Db, ref: string) {
  const post = await findPost(db, ref)
  const [content, category, tags] = await Promise.all([
    loadContent(db, 'post', post.id),
    new CategoryStore(db).query().byId(post.categoryId).first(),
    new TagStore(db).query().taggedTo({ table: 'post', id: post.id }).all(),
  ])
  return {
    id: post.id,
    shortid: post.shortid,
    name: localizedName('post', post.id, post.name, content.translations),
    slug: post.slug,
    status: post.status,
    category: category ? { id: category.id, name: category.name, slug: category.slug } : null,
    tags: tags.map((tag) => ({ id: tag.id, name: tag.name, slug: tag.slug })),
    ...contentOut(content),
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
  }
}

export async function createPost(
  db: Db,
  input: PostInput & { name: Localized; slug: string; category: string },
) {
  await checkInput(db, input)
  const id = v7()
  const next = withChanges('post', id, NO_CONTENT, input)
  await writes.addPost(db, id, {
    name: next.name ?? '',
    slug: input.slug,
    status: input.status ?? 'draft',
    categoryId: (await findCategory(db, input.category)).id,
    tagIds: await findTagIds(db, input.tags ?? []),
    blocks: next.blocks,
    attributes: next.attributes,
    translations: next.translations,
  })
  return getPost(db, id)
}

export async function updatePost(db: Db, ref: string, input: PostInput) {
  await checkInput(db, input)
  const post = await findPost(db, ref)
  const [current, tagIds, categoryId] = await Promise.all([
    loadContent(db, 'post', post.id),
    input.tags ? findTagIds(db, input.tags) : postTagIds(db, post.id),
    input.category ? findCategory(db, input.category).then((c) => c.id) : post.categoryId,
  ])
  const next = withChanges('post', post.id, current, input)
  await writes.updatePost(db, post.id, {
    name: next.name ?? post.name,
    slug: input.slug ?? post.slug,
    status: input.status ?? post.status,
    categoryId,
    tagIds,
    blocks: next.blocks,
    attributes: next.attributes,
    translations: next.translations,
  })
  return getPost(db, post.id)
}

export async function deletePost(db: Db, ref: string) {
  const post = await findPost(db, ref)
  await writes.deletePost(db, post.id)
  return { deleted: post.id }
}

// ─── Categories ──────────────────────────────────────────────────────────────

export async function listCategories(db: Db) {
  const categories = await new CategoryStore(db).query().all()
  return { categories: categories.map(entitySummary) }
}

export async function getCategory(db: Db, ref: string) {
  const category = await findCategory(db, ref)
  const content = await loadContent(db, 'category', category.id)
  return {
    ...entitySummary(category),
    name: localizedName('category', category.id, category.name, content.translations),
    ...contentOut(content),
  }
}

export async function createCategory(
  db: Db,
  input: CategoryInput & { name: Localized; slug: string },
) {
  await checkInput(db, input)
  const id = v7()
  const next = withChanges('category', id, NO_CONTENT, input)
  await new CategoryStore(db).add(id, {
    ...payloadOf(next),
    name: next.name ?? '',
    slug: input.slug,
  })
  return getCategory(db, id)
}

export async function updateCategory(db: Db, ref: string, input: CategoryInput) {
  await checkInput(db, input)
  const category = await findCategory(db, ref)
  const next = withChanges(
    'category',
    category.id,
    await loadContent(db, 'category', category.id),
    input,
  )
  await new CategoryStore(db).update(category.id, {
    ...payloadOf(next),
    name: next.name ?? category.name,
    slug: input.slug ?? category.slug,
  })
  return getCategory(db, category.id)
}

// Deleting a category deletes its posts too, so one with posts stays
export async function deleteCategory(db: Db, ref: string) {
  const category = await findCategory(db, ref)
  if (category.postCount > 0) {
    throw invalid(
      `The category "${category.name}" has ${category.postCount} posts, which deleting it would delete too: move them to another category, or delete them, first`,
    )
  }
  await new CategoryStore(db).delete(category.id)
  return { deleted: category.id }
}

// ─── Tags ────────────────────────────────────────────────────────────────────

export async function listTags(db: Db) {
  const tags = await new TagStore(db).query().withPostCount().all()
  return { tags: tags.map(entitySummary) }
}

export async function getTag(db: Db, ref: string) {
  const tag = await findTag(db, ref)
  const content = await loadContent(db, 'tag', tag.id)
  return {
    ...entitySummary(tag),
    name: localizedName('tag', tag.id, tag.name, content.translations),
    ...contentOut(content),
  }
}

export async function createTag(db: Db, input: TagInput & { name: Localized; slug: string }) {
  await checkInput(db, input)
  const id = v7()
  const next = withChanges('tag', id, NO_CONTENT, input)
  await writes.addTag(db, id, { ...payloadOf(next), name: next.name ?? '', slug: input.slug })
  return getTag(db, id)
}

export async function updateTag(db: Db, ref: string, input: TagInput) {
  await checkInput(db, input)
  const tag = await findTag(db, ref)
  const next = withChanges('tag', tag.id, await loadContent(db, 'tag', tag.id), input)
  await writes.updateTag(db, tag.id, {
    ...payloadOf(next),
    name: next.name ?? tag.name,
    slug: input.slug ?? tag.slug,
  })
  return getTag(db, tag.id)
}

export async function deleteTag(db: Db, ref: string) {
  const tag = await findTag(db, ref)
  await writes.deleteTag(db, tag.id)
  return { deleted: tag.id }
}

// ─── Pages ───────────────────────────────────────────────────────────────────

export async function listPages(db: Db) {
  const pages = await new PageStore(db).query().all()
  return { pages: pages.map((page) => ({ id: page.id, key: page.key })) }
}

export async function getPage(db: Db, ref: string) {
  const page = await findPage(db, ref)
  return { id: page.id, key: page.key, ...contentOut(await loadContent(db, 'page', page.id)) }
}

export async function createPage(db: Db, input: PageInput & { key: string }) {
  await checkInput(db, input)
  const id = v7()
  const next = withChanges('page', id, NO_CONTENT, input)
  await new PageStore(db).add(id, { ...payloadOf(next), key: input.key })
  return getPage(db, id)
}

export async function updatePage(db: Db, ref: string, input: PageInput) {
  await checkInput(db, input)
  const page = await findPage(db, ref)
  const next = withChanges('page', page.id, await loadContent(db, 'page', page.id), input)
  await new PageStore(db).update(page.id, { ...payloadOf(next), key: input.key ?? page.key })
  return getPage(db, page.id)
}

export async function deletePage(db: Db, ref: string) {
  const page = await findPage(db, ref)
  await new PageStore(db).delete(page.id)
  return { deleted: page.id }
}

// ─── Assets ──────────────────────────────────────────────────────────────────

export async function getAsset(db: Db, id: string) {
  const meta = await new AssetStore(db).getMeta(id)
  if (!meta) throw missing(`There's no asset ${id}`)
  return { ...meta, path: getAssetUrl(id) }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function loadContent(db: Db, table: Table, id: string): Promise<Content> {
  const [blocks, attributes, translations] = await Promise.all([
    new BlockStore(db).query().parentedBy({ table, id }).all(),
    new AttributeStore(db).query().parentedBy({ table, id }).all(),
    new LocalizationStore(db).getByParentId(table, id),
  ])
  return { blocks, attributes, translations }
}

function contentOut(content: Content) {
  const locale = siteLocales().default
  return {
    attributes: serializeAttributeList(content.attributes, content.translations, locale),
    blocks: serializeBlocks(content.blocks, content.translations, locale),
  }
}

const payloadOf = ({ blocks, attributes, translations }: Content) => ({
  blocks,
  attributes,
  translations,
})

// an entity's name in each language: its own, in the default one, and its translations
function localizedName(table: Table, id: string, name: string, translations: Translations) {
  const locale = siteLocales().default
  const key = `${table}:${id}:name`
  const out: Localized = { [locale]: name }
  for (const [other, entries] of Object.entries(translations)) {
    if (other !== locale && entries[key]) out[other] = entries[key]
  }
  return out
}

// The content with the input's changes, and the name in the default language when
// the input gives one. Blocks and attributes come from blocks-JSON under ids of
// their own, as the JSON editor makes them, and the translations of those they
// replace go.
function withChanges(
  table: Table,
  id: string,
  current: Content,
  input: ContentInput,
): Content & { name?: string } {
  const locale = siteLocales().default
  let { blocks, attributes } = current
  let translations = structuredClone(current.translations)
  if (input.blocks) {
    ;({ blocks, translations } = deserializeData(
      input.blocks,
      translations,
      locale,
      current.blocks,
    ))
  }
  if (input.attributes) {
    const replaced = new Set(current.attributes.map((attr) => `attribute:${attr.id}:text`))
    for (const entries of Object.values(translations)) {
      for (const key of Object.keys(entries)) if (replaced.has(key)) delete entries[key]
    }
    attributes = deserializeAttributes(input.attributes, translations, locale)
  }
  let name: string | undefined
  if (input.name) {
    name = input.name[locale]
    if (!name) throw invalid(`The name needs its text in ${locale}, the site's default language`)
    const key = `${table}:${id}:name`
    for (const entries of Object.values(translations)) delete entries[key]
    for (const [other, text] of Object.entries(input.name)) {
      if (other !== locale && text) (translations[other] ??= {})[key] = text
    }
  }
  return { blocks, attributes, translations, name }
}

// that the input's languages are the site's, and that its blocks' assets are there
async function checkInput(db: Db, input: ContentInput): Promise<void> {
  const { all } = siteLocales()
  const used = new Set<string>()
  const add = (texts: Record<string, string> | undefined) => {
    for (const locale of Object.keys(texts ?? {})) used.add(locale)
  }
  const addAttributes = (list: SerializedAttribute[] | undefined) => {
    for (const attr of list ?? []) add(attr.translations)
  }
  const assets: { id: string; image: boolean }[] = []
  const walk = (blocks: SerializedBlock[] | undefined) => {
    for (const block of blocks ?? []) {
      addAttributes(block.attributes)
      if (block.type === 'text') add(block.translations)
      if (block.type === 'image') {
        add(block.alt)
        assets.push({ id: block.assetId, image: true })
      }
      if (block.type === 'asset') assets.push({ id: block.assetId, image: false })
      if (block.type === 'group') walk(block.blocks)
    }
  }
  add(input.name)
  addAttributes(input.attributes)
  walk(input.blocks)

  const unknown = [...used].filter((locale) => !all.includes(locale))
  if (unknown.length > 0) {
    throw invalid(
      `The site has no language ${unknown.map((l) => `"${l}"`).join(', ')}: its languages are ${all.join(', ')}`,
    )
  }
  if (assets.length === 0) return
  const mimes = await new AssetStore(db).getMimes([...new Set(assets.map((a) => a.id))])
  for (const asset of assets) {
    const mime = mimes[asset.id]
    if (!mime) {
      throw invalid(
        `There's no asset ${asset.id}: upload the file first, and use the id the upload answers with`,
      )
    }
    if (asset.image && !mime.startsWith('image/')) {
      throw invalid(`The asset ${asset.id} is ${mime}, and an image block's is an image`)
    }
  }
}

async function findPost(db: Db, ref: string): Promise<PostData> {
  const query = new PostStore(db).query()
  const post = (await query.byId(ref).first()) ?? (await query.byShortId(ref).first())
  if (!post) throw missing(`There's no post ${ref}`)
  return post
}

async function findCategory(db: Db, ref: string): Promise<CategoryData> {
  const query = new CategoryStore(db).query()
  const category = (await query.byId(ref).first()) ?? (await query.byShortId(ref).first())
  if (!category) throw missing(`There's no category ${ref}`)
  return category
}

async function findTag(db: Db, ref: string): Promise<TagData> {
  const query = new TagStore(db).query()
  const tag = (await query.byId(ref).first()) ?? (await query.byShortId(ref).first())
  if (!tag) throw missing(`There's no tag ${ref}`)
  return tag
}

async function findTagIds(db: Db, refs: string[]): Promise<string[]> {
  const tags = await Promise.all(refs.map((ref) => findTag(db, ref)))
  return [...new Set(tags.map((tag) => tag.id))]
}

async function postTagIds(db: Db, postId: string): Promise<string[]> {
  const tags = await new TagStore(db).query().taggedTo({ table: 'post', id: postId }).all()
  return tags.map((tag) => tag.id)
}

async function findPage(db: Db, ref: string): Promise<PageData> {
  const query = new PageStore(db).query()
  const page = (await query.byId(ref).first()) ?? (await query.byKey(ref).first())
  if (!page) throw missing(`There's no page ${ref}`)
  return page
}

const postSummary = (post: PostData) => ({
  id: post.id,
  shortid: post.shortid,
  name: post.name,
  slug: post.slug,
  status: post.status,
  categoryId: post.categoryId,
  createdAt: post.createdAt,
  updatedAt: post.updatedAt,
})

const entitySummary = (entity: CategoryData | TagData) => ({
  id: entity.id,
  shortid: entity.shortid,
  name: entity.name,
  slug: entity.slug,
  postCount: entity.postCount ?? 0,
})

const invalid = (message: string) => new ApiError(message).expose().withStatus(400)
const missing = (message: string) => new ApiError(message).expose().withStatus(404)
