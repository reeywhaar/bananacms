'use server'

import type { TagPayload } from '#cms/services/TagStore.ts'
import { adminAction } from '#cms/lib/adminAction.ts'
import * as writes from '#cms/lib/entity_writes.ts'
import { getDb } from '#cms/framework/context.ts'

export const editTag = adminAction(async (ctx, id: string, payload: TagPayload): Promise<void> => {
  await writes.updateTag(getDb(ctx), id, payload)
})

export const addTag = adminAction(async (ctx, id: string, payload: TagPayload): Promise<void> => {
  await writes.addTag(getDb(ctx), id, payload)
})

export const deleteTag = adminAction(async (ctx, id: string): Promise<void> => {
  await writes.deleteTag(getDb(ctx), id)
})
