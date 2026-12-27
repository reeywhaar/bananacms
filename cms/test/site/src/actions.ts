'use server'

import { defineAction, redirect } from '@reeywhaar/bananacms'

// does nothing: the tests post it to pages, signed out, to see what comes after
export const touch = defineAction(async () => {}, { public: true })

// answers with a word, for the tests to find in an action's answer
export const ping = defineAction(async () => 'pong from the action', { public: true })

// sends the browser to the second post
export const away = defineAction(
  async (): Promise<void> => {
    redirect('/posts/2')
  },
  { public: true },
)

// a server function that isn't public, so a visitor without a session can't run it
export async function boom(): Promise<void> {
  throw new Error('boom ran')
}
