import type { BlockData } from '@reeywhaar/bananacms'
import { byKey, childrenOf, textOf } from '@app/lib/content.ts'
import { t } from '@app/lib/i18n.ts'
import { BlockFrame } from './BlockFrame.tsx'
import { PollOptions } from './PollOptions.tsx'
import { parseVotes } from './votes.ts'

// The Main page's poll group: its question, the options in its options group,
// and their counts in its votes meta block, which each vote updates (poll.ts)
export function PollBlock(props: { poll: BlockData | undefined; locale: string }) {
  const blocks = childrenOf(props.poll)
  const votesBlock = byKey(blocks, 'votes')
  if (votesBlock?.content.type !== 'meta') return null
  const options = childrenOf(byKey(blocks, 'options')).flatMap((block) =>
    block.content.type === 'text' ? [{ key: block.content.key, label: block.content.text }] : [],
  )
  const strings = t(props.locale)

  return (
    <BlockFrame source="CMS: page “Main page”, group poll">
      <h2 className="text-xl font-semibold">{textOf(blocks, 'question')}</h2>
      <PollOptions
        blockId={votesBlock.id}
        options={options}
        votes={parseVotes(votesBlock.content.text)}
        label={strings.vote}
        pendingLabel={strings.voting}
      />
    </BlockFrame>
  )
}
