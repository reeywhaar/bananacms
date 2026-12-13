'use server'

import { adminAction } from '#cms/lib/adminAction.ts'
import * as writes from '#cms/lib/entity_writes.ts'
import type { PostPayload } from '#cms/services/PostStore.ts'
import { getDb } from '#cms/framework/context.ts'

export const editPost = adminAction(
  async (ctx, id: string, payload: PostPayload): Promise<void> => {
    await writes.updatePost(getDb(ctx), id, payload)
  },
)

export const addPost = adminAction(async (ctx, id: string, payload: PostPayload): Promise<void> => {
  await writes.addPost(getDb(ctx), id, payload)
})

export const deletePost = adminAction(async (ctx, id: string): Promise<void> => {
  await writes.deletePost(getDb(ctx), id)
})
