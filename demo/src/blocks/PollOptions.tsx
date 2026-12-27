'use client'

import { useActionState } from 'react'
import { vote } from './poll.ts'
import { VoteButton } from './VoteButton.tsx'

// A poll's options, each with its count and share, and a form to vote for it. The
// counts are the ones the page came with, and then the ones the last vote answered
// with: an action's answer doesn't bring the page again. Without JavaScript a form
// posts as a page would, and the page comes back with the vote.
export function PollOptions(props: {
  blockId: string
  options: { key: string; label: string }[]
  votes: Record<string, number>
  label: string
  pendingLabel: string
}) {
  const [votes, voteAction] = useActionState(vote, props.votes)
  const count = (key: string) => votes[key] ?? 0
  const total = props.options.reduce((sum, option) => sum + count(option.key), 0)

  return (
    <ul className="mt-4 space-y-4">
      {props.options.map((option) => {
        const percent = total ? Math.round((count(option.key) / total) * 100) : 0
        return (
          <li key={option.key}>
            <form action={voteAction} className="flex items-center gap-4">
              <input type="hidden" name="blockId" value={props.blockId} />
              <input type="hidden" name="option" value={option.key} />
              <div className="flex-1">
                <div className="flex justify-between text-sm">
                  <span>{option.label}</span>
                  <span className="text-stone-500 tabular-nums">
                    {count(option.key)} · {percent}%
                  </span>
                </div>
                <div className="mt-1 h-2 rounded-full bg-amber-100">
                  <div
                    className="h-2 rounded-full bg-amber-400 transition-[width]"
                    style={{ width: `${percent}%` }}
                  />
                </div>
              </div>
              <VoteButton label={props.label} pendingLabel={props.pendingLabel} />
            </form>
          </li>
        )
      })}
    </ul>
  )
}
