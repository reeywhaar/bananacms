'use server'

import { defineAction, getDb } from '@reeywhaar/bananacms'
import { BlockStore } from '@reeywhaar/bananacms/stores'
import { parseVotes } from './votes.ts'

// A vote for the option a poll's form names: its count, in the votes block the form
// names too, goes up by one. It answers with every option's count, for the poll to
// show (PollOptions.tsx), and leaves aside the counts useActionState hands it, as
// the block's are newer. Public, so visitors vote without signing in.
export const vote = defineAction(
  async (
    ctx,
    _shown: Record<string, number>,
    formData: FormData,
  ): Promise<Record<string, number>> => {
    const blockId = String(formData.get('blockId') ?? '')
    const option = String(formData.get('option') ?? '')
    const blocks = new BlockStore(getDb(ctx))
    const block = await blocks.query().byId(blockId).first()
    if (block?.content.type !== 'meta' || block.content.key !== 'votes') {
      throw new Error(`No poll's votes in block ${blockId}`)
    }
    const votes = parseVotes(block.content.text)
    votes[option] = (votes[option] ?? 0) + 1
    await blocks.updateContent(blockId, { ...block.content, text: JSON.stringify(votes) })
    return votes
  },
  { public: true },
)
