import { and, eq } from 'drizzle-orm'
import type { Db } from './db/client.ts'
import { parentTag } from './db/schema.ts'
import { type PostPayload, PostStore } from '../services/PostStore.ts'
import { PostSearchStore } from '../services/PostSearchStore.ts'
import { type TagPayload, TagStore } from '../services/TagStore.ts'

// The writes of posts and tags with what goes with them, the search index of the
// posts they touch, for the admin's actions and the agents' tools alike. Pages and
// categories are written by their stores alone.

export async function addPost(db: Db, id: string, payload: PostPayload): Promise<void> {
  await new PostStore(db).add(id, payload)
  await new PostSearchStore(db).rebuildPostIndex(id)
}

export async function updatePost(db: Db, id: string, payload: PostPayload): Promise<void> {
  await new PostStore(db).update(id, payload)
  await new PostSearchStore(db).rebuildPostIndex(id)
}

export async function deletePost(db: Db, id: string): Promise<void> {
  await new PostSearchStore(db).deletePostIndex(id)
  await new PostStore(db).delete(id)
}

export async function addTag(db: Db, id: string, payload: TagPayload): Promise<void> {
  await new TagStore(db).add(id, payload)
}

// the index has the tags' names, so the tag's posts are indexed again
export async function updateTag(db: Db, id: string, payload: TagPayload): Promise<void> {
  await new TagStore(db).update(id, payload)
  await new PostSearchStore(db).rebuildPostsWithTag(id)
}

export async function deleteTag(db: Db, id: string): Promise<void> {
  // the tag's posts, found before deleting it cascades to parent_tag
  const rows = await db
    .select({ postId: parentTag.parentId })
    .from(parentTag)
    .where(and(eq(parentTag.tagId, id), eq(parentTag.parentTable, 'post')))
  await new TagStore(db).delete(id)
  for (const { postId } of rows) {
    await new PostSearchStore(db).rebuildPostIndex(postId)
  }
}
