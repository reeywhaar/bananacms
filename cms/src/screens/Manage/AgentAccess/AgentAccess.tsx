'use client'

import { type FC, useEffect, useState } from 'react'
import { Dialog } from '#cms/components/Dialog/Dialog.tsx'
import { Sparkles } from '#cms/components/icons.tsx'
import { SegmentedControl } from '#cms/components/SegmentedControl/SegmentedControl.tsx'
import { useToast } from '#cms/components/Toast/Toast.tsx'
import { handleServerResult } from '#cms/lib/serverActions.ts'
import { extractErrorMessage } from '#cms/utils/extractErrorMessage.ts'
import {
  createAgentLink,
  extendAgentToken,
  listAgentTokens,
  revokeAgentToken,
  type AgentTokenView,
} from './actions.ts'

type Scope = AgentTokenView['scope']

const SCOPES: { value: Scope; label: string }[] = [
  { value: 'write', label: 'Read and write' },
  { value: 'read', label: 'Read' },
]

const SCOPE_HINTS: Record<Scope, string> = {
  write:
    'Reads, and creates, changes and deletes posts, pages, categories and tags, and uploads files.',
  read: 'Reads posts, pages, categories and tags.',
}

// how long is left until `iso`, in hours and minutes: "25m", "1h 26m", and "0m" once it's past
export const timeLeft = (iso: string, now: number): string => {
  const minutes = Math.max(0, Math.floor((new Date(iso).getTime() - now) / 60_000))
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`
}

// the clock the countdowns and the count run on: every few seconds while the
// dialog shows them, and every half minute for the count alone
const useNow = (fast: boolean): number => {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const tick = window.setInterval(() => setNow(Date.now()), fast ? 5_000 : 30_000)
    return () => window.clearInterval(tick)
  }, [fast])
  return now
}

// Agent access, in the admin bar: how many agents have access, and a dialog that
// makes a link to paste into another, and lists those with access, each with its
// time left, more time, and a way out. A link opens instructions for the site's
// MCP server and a token acting as the signed-in user (lib/agent/endpoints.ts).
export const AgentAccess: FC = () => {
  const [open, setOpen] = useState(false)
  const [agents, setAgents] = useState<AgentTokenView[]>([])
  const [link, setLink] = useState<{ url: string; token: AgentTokenView } | null>(null)
  const [scope, setScope] = useState<Scope>('write')
  const [busy, setBusy] = useState(false)
  const showToast = useToast()
  const now = useNow(open)
  // a token runs out by itself, and goes from the list and the count then
  const working = agents.filter((agent) => new Date(agent.expiresAt).getTime() > now)

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (err) {
      showToast('error', extractErrorMessage(err), { timeout: 3000 })
    } finally {
      setBusy(false)
    }
  }
  const refresh = async () => setAgents(handleServerResult(await listAgentTokens()))

  useEffect(() => {
    listAgentTokens().then(
      (result) => setAgents(handleServerResult(result)),
      () => {},
    )
  }, [])

  const makeLink = () =>
    run(async () => {
      setLink(handleServerResult(await createAgentLink(scope)))
      await refresh()
    })
  const extend = (id: string) =>
    run(async () => {
      handleServerResult(await extendAgentToken(id))
      await refresh()
    })
  const revoke = (id: string) =>
    run(async () => {
      handleServerResult(await revokeAgentToken(id))
      if (link?.token.id === id) setLink(null)
      await refresh()
    })
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      showToast('info', 'Copied the link.', { timeout: 1500 })
    } catch {
      showToast('error', "Couldn't copy: select the link and copy it.", { timeout: 3000 })
    }
  }
  // the token the link shows, as the list has it, so +30 min shows there too
  const linkToken = link && (working.find((agent) => agent.id === link.token.id) ?? link.token)

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true)
          setLink(null)
          void run(refresh)
        }}
        aria-label="Agent access"
        title="Agent access"
        className="interactive flex items-center gap-1 text-sm"
      >
        <Sparkles size={16} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />
        <span className="hidden sm:inline">Agents</span>
        {working.length > 0 && (
          <span className="gradient-accent rounded-full px-1.5 text-xs text-white tabular-nums">
            {working.length}
          </span>
        )}
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Agent access"
        footer={
          <button type="button" className="button" onClick={() => setOpen(false)}>
            Close
          </button>
        }
      >
        {link && linkToken ? (
          <section className="flex flex-col gap-2 text-sm">
            <p>
              Paste this link into an agent. It opens instructions for the site&apos;s MCP server
              and a token that can {link.token.scope === 'write' ? 'read and write' : 'only read'}.
            </p>
            <div className="flex items-start gap-2 rounded bg-gray-100 p-2">
              {/* a link, so the page can be looked at before it's handed over */}
              <a
                href={link.url}
                target="_blank"
                rel="noreferrer"
                className="min-w-0 flex-1 break-all font-mono text-xs hover:underline"
              >
                {link.url}
              </a>
              <button type="button" className="button-sm" onClick={() => copy(link.url)}>
                Copy
              </button>
            </div>
            <p className="text-xs text-gray-500 tabular-nums">
              The link shows the token for {timeLeft(link.token.linkExpiresAt, now)} more, and the
              token works for {timeLeft(linkToken.expiresAt, now)}.
            </p>
            <div>
              <button type="button" className="button-sm-plain" onClick={() => setLink(null)}>
                Another link
              </button>
            </div>
          </section>
        ) : (
          <section className="flex flex-col gap-2 text-sm">
            <p>
              A link for an agent, with instructions for the site&apos;s MCP server and a token that
              acts as you. The link shows the token for 5 minutes, and the token works for 30, which
              you can extend.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl value={scope} onChange={setScope} options={SCOPES} size="sm" />
              <button type="button" className="button" disabled={busy} onClick={makeLink}>
                Make link
              </button>
            </div>
            {/* both, in one cell, the other one hidden, so the dialog stays as tall
                whichever is chosen */}
            <div className="grid text-xs text-gray-500">
              {SCOPES.map((option) => (
                <p
                  key={option.value}
                  aria-hidden={option.value !== scope}
                  className={`col-start-1 row-start-1 ${option.value === scope ? '' : 'invisible'}`}
                >
                  {SCOPE_HINTS[option.value]}
                </p>
              ))}
            </div>
          </section>
        )}

        <section className="flex flex-col gap-1 border-t border-gray-200 pt-3">
          <h3 className="text-sm font-semibold text-gray-700">With access</h3>
          {working.length === 0 ? (
            <p className="text-sm text-gray-500">No agents have access.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-gray-200">
              {working.map((agent) => (
                <li key={agent.id} className="flex items-center gap-2 py-2">
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-mono text-sm">{agent.name}</span>
                    <span className="text-xs text-gray-500 tabular-nums">
                      {agent.scope === 'write' ? 'reads and writes' : 'reads'} ·{' '}
                      {timeLeft(agent.expiresAt, now)} left
                    </span>
                  </div>
                  <button
                    type="button"
                    className="button-sm-plain"
                    disabled={busy}
                    title="Thirty more minutes"
                    onClick={() => extend(agent.id)}
                  >
                    +30 min
                  </button>
                  <button
                    type="button"
                    className="button-danger text-xs"
                    disabled={busy}
                    onClick={() => revoke(agent.id)}
                  >
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </Dialog>
    </>
  )
}
