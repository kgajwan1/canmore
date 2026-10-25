import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ArrowUp, LoaderCircle, Sparkles, X } from 'lucide-react'
import { useSessionChat } from '@/hooks/useSessionChat'
import { ChatSessionPane } from '@/components/chat-session'
import { createEmptyChatTabViewState } from '@/lib/chat-conversation'
import { mailAgentConfig } from '@/lib/mail-agent'


async function connectedGmailAccount(): Promise<string | null> {
  const [oauth, status] = await Promise.all([
    window.ipc.invoke('oauth:getState', null),
    window.ipc.invoke('gmail:getConnectionStatus', {}),
  ])
  if (!oauth.config.google?.connected || !status.connected || !status.hasRequiredScope) return null
  if (!status.email) throw new Error('The connected Gmail address could not be verified. Reconnect Gmail and try again.')
  return status.email
}

export function AskMailButton({ threadId, searchQuery, onConnect }: {
  threadId?: string | null
  searchQuery?: string
  onConnect: () => void
}) {
  const [accountEmail, setAccountEmail] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sessions, setSessions] = useState<ReadonlyMap<string, string>>(() => new Map())
  const checkingRef = useRef(false)
  const rememberSession = useCallback((sessionId: string) => {
    if (accountEmail) setSessions((current) => new Map(current).set(accountEmail.toLowerCase(), sessionId))
  }, [accountEmail])

  const openMail = async () => {
    if (checkingRef.current) return
    checkingRef.current = true
    setChecking(true)
    setError(null)
    try {
      const email = await connectedGmailAccount()
      if (!email) {
        setOpen(false)
        onConnect()
        return
      }
      setAccountEmail(email)
      setOpen(true)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Gmail access could not be checked.')
    } finally {
      checkingRef.current = false
      setChecking(false)
    }
  }

  return (
    <>
      <button type="button" className="gmail-ask-mail-button" onClick={() => void openMail()} disabled={checking}>
        {checking ? <LoaderCircle size={16} className="animate-spin" /> : <Sparkles size={16} />}
        Ask Mail
      </button>
      {error && <span role="alert" className="max-w-64 text-xs text-destructive">{error}</span>}
      {open && accountEmail && (
        <div className="pointer-events-none fixed inset-0 z-[60] flex justify-end" role="presentation">
          <section aria-label="Ask Mail" onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') setOpen(false) }} className="pointer-events-auto flex h-full w-full max-w-xl flex-col border-l border-border bg-background p-5 text-foreground shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">Ask Mail</h2>
                <p className="text-xs text-muted-foreground">{accountEmail}</p>
                <p className="mt-1 text-xs text-muted-foreground">Search, read, and draft. Every send requires your approval.</p>
              </div>
              <button type="button" aria-label="Close Ask Mail" onClick={() => setOpen(false)} className="rounded-lg p-2 hover:bg-accent"><X size={18} /></button>
            </div>
            <MailSession
              key={accountEmail.toLowerCase()}
              accountEmail={accountEmail}
              threadId={threadId}
              searchQuery={searchQuery}
              sessionId={sessions.get(accountEmail.toLowerCase()) ?? null}
              onSessionCreated={rememberSession}
              onConnect={() => { setOpen(false); onConnect() }}
            />
          </section>
        </div>
      )}
    </>
  )
}

function MailSession({ accountEmail, threadId, searchQuery, sessionId, onSessionCreated, onConnect }: {
  accountEmail: string
  threadId?: string | null
  searchQuery?: string
  sessionId: string | null
  onSessionCreated: (id: string) => void
  onConnect: () => void
}) {
  const session = useSessionChat(sessionId)
  const [emptyState] = useState(createEmptyChatTabViewState)
  const [message, setMessage] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [creating, setCreating] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const creationInFlight = useRef(false)
  const config = useMemo(() => mailAgentConfig(accountEmail, threadId, searchQuery), [accountEmail, threadId, searchQuery])

  useEffect(() => {
    if (sessionId || creationInFlight.current) return
    creationInFlight.current = true
    setCreating(true)
    void window.ipc.invoke('sessions:create', { title: 'Ask Mail' }).then(({ sessionId: id }) => {
      onSessionCreated(id)
      setError(null)
    }).catch((caught: unknown) => {
      setError(caught instanceof Error ? caught.message : 'The mail session could not be started.')
    }).finally(() => {
      creationInFlight.current = false
      setCreating(false)
    })
  }, [sessionId, onSessionCreated, attempt])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submittingRef.current || !sessionId || !message.trim()) return
    submittingRef.current = true
    setSubmitting(true)
    setError(null)
    try {
      const email = await connectedGmailAccount()
      if (!email || email.toLowerCase() !== accountEmail.toLowerCase()) {
        throw new Error('Gmail disconnected or changed accounts. Close Ask Mail, check Connected Accounts, and reopen it.')
      }
      await session.sendOrQueueMessage({ role: 'user', content: message.trim() }, config)
      setMessage('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Your mail question could not be sent.')
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <div className="mt-4 flex min-h-0 flex-1 flex-col">
      {(error || session.error) && <p role="alert" className="mb-2 text-sm text-destructive">{error ?? session.error}</p>}
      {!sessionId && !creating && <button type="button" onClick={() => setAttempt((value) => value + 1)} className="mb-2 text-sm underline">Retry starting Ask Mail</button>}
      {(creating || session.loading) && <p role="status" className="text-sm text-muted-foreground">Loading mail conversation…</p>}
      <div className="min-h-0 flex-1">
        <ChatSessionPane
          tab={{ id: 'ask-mail', chatId: sessionId ?? 'ask-mail', runId: sessionId }}
          isActive
          emptyStateVariant="mail"
          tabState={{ ...(session.chatState ?? emptyState), runId: sessionId }}
          viewportAnchor={undefined}
          onPickPrompt={setMessage}
          isToolOpenForTab={() => undefined}
          setToolOpenForTab={() => undefined}
          activeIsWorking={session.chatState?.isProcessing ?? false}
          activeIsProcessing={session.chatState?.isProcessing ?? false}
          activeIsReasoning={session.chatState?.isReasoning ?? false}
          onPermissionResponse={(toolCallId, _subflow, response) => session.respondToPermission(toolCallId, response === 'approve' ? 'allow' : 'deny')}
          onAskHumanResponse={(toolCallId, _subflow, response) => session.answerAskHuman(toolCallId, response)}
        />
      </div>
      <form onSubmit={(event) => void submit(event)} className="mt-3 flex items-end gap-2 border-t border-border pt-3">
        <textarea
          aria-label="Message Ask Mail"
          placeholder="Ask about your Gmail or draft a reply…"
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit() }
          }}
          disabled={!sessionId || session.loading || submitting}
          rows={2}
          className="min-h-11 flex-1 resize-none rounded-xl border border-border bg-background px-3 py-2 text-sm"
        />
        <button type="submit" aria-label="Send mail question" disabled={!sessionId || session.loading || submitting || !message.trim()} className="rounded-xl bg-primary p-3 text-primary-foreground disabled:opacity-40"><ArrowUp size={18} /></button>
      </form>
      <button type="button" onClick={onConnect} className="mt-2 self-start text-xs text-muted-foreground underline">Connected Accounts</button>
    </div>
  )
}
