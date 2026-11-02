import { lazy, Suspense, useEffect, useState } from 'react';
import { CalendarDays, CircleAlert, CircleHelp, Mail, Plug, Server, X } from 'lucide-react';
import { rowboatHost } from '@x/shared';
import { connectedGmailAccount } from '@/lib/mail-agent';
import { useSupportHistory } from '../use-support-history';
import { SupportChatHistory } from './SupportChatHistory';

const RowboatSupportAssistant = lazy(async () => {
  const module = await import('./RowboatSupportAssistant');
  return { default: module.RowboatSupportAssistant };
});

const EmailView = lazy(async () => {
  const module = await import('@/components/email-view');
  return { default: module.EmailView };
});

const ConnectedAccountsSettings = lazy(async () => {
  const module = await import('@/components/settings/connected-accounts-settings');
  return { default: module.ConnectedAccountsSettings };
});

const SettingsDialog = lazy(async () => {
  const module = await import('@/components/settings-dialog');
  return { default: module.SettingsDialog };
});

const panelDetails: Record<rowboatHost.RowboatHostAction, { title: string; description: string; icon: typeof CircleHelp }> = {
  'support:open': {
    title: 'Canmore Support',
    description: 'Ask about your business or connected Gmail. Every email send requires approval.',
    icon: CircleHelp,
  },
  'support:send': {
    title: 'Canmore Support',
    description: 'Your message is ready for the support assistant.',
    icon: CircleHelp,
  },
  'integrations:open': {
    title: 'FinGage Integrations',
    description: 'Connect services using Rowboat’s existing secure setup flows.',
    icon: Plug,
  },
  'integrations:openConnections': {
    title: 'Connected Accounts',
    description: 'Review connected services and their authorization status.',
    icon: Plug,
  },
  'integrations:openMcp': {
    title: 'MCP Servers',
    description: 'Configure the approved tool servers available to Rowboat.',
    icon: Plug,
  },
  'sources:openEmail': {
    title: 'Email Source',
    description: 'Review external email context before importing any business records.',
    icon: Mail,
  },
  'sources:openCalendar': {
    title: 'Calendar Source',
    description: 'Review external calendar context before importing any business records.',
    icon: CalendarDays,
  },
};

export function RowboatHostPanel() {
  const [event, setEvent] = useState<rowboatHost.RowboatHostEvent | null>(null);
  const [supportMailbox, setSupportMailbox] = useState<{ businessId?: string; email: string | null; error?: string } | null>(null);
  const supportBusinessId = event?.context?.businessId;
  const isSupportAction = event?.action === 'support:open' || event?.action === 'support:send';
  const supportScope = JSON.stringify([supportBusinessId ?? null, supportMailbox?.email?.toLowerCase() ?? null]);
  const supportMailboxReady = supportMailbox && supportMailbox.businessId === supportBusinessId;
  const history = useSupportHistory(isSupportAction && !event?.error && supportMailboxReady ? supportScope : null);

  const selectConversation = (sessionId: string | null) => {
    history.select(sessionId);
    setEvent((current) => current ? { ...current, action: 'support:open', message: undefined } : current);
  };

  useEffect(() => {
    if (!isSupportAction) return;
    let active = true;
    void connectedGmailAccount().then((email) => ({ email })).catch((error: unknown) => ({
      email: null,
      error: error instanceof Error ? error.message : 'Gmail account verification is temporarily unavailable.',
    })).then((mailbox) => {
      if (active) setSupportMailbox({ businessId: supportBusinessId, ...mailbox });
    });
    return () => { active = false; };
  }, [isSupportAction, supportBusinessId]);

  useEffect(() => {
    const handleHostAction = (nativeEvent: Event) => {
      const result = rowboatHost.RowboatHostEventSchema.safeParse(
        (nativeEvent as CustomEvent<unknown>).detail,
      );
      if (result.success) {
        if (result.data.action !== 'support:open' && result.data.action !== 'support:send') setSupportMailbox(null);
        setEvent(result.data);
      }
    };

    window.addEventListener('rowboat:host-action', handleHostAction);
    return () => window.removeEventListener('rowboat:host-action', handleHostAction);
  }, []);

  const closePanel = () => {
    setSupportMailbox(null);
    setEvent(null);
  };

  if (!event) return null;

  if (event.action === 'integrations:openMcp') {
    return (
      <Suspense fallback={<div role="status">Loading Rowboat settings…</div>}>
        <SettingsDialog
          open
          defaultTab="mcp"
          onOpenChange={(open) => {
            if (!open) closePanel();
          }}
        />
      </Suspense>
    );
  }

  const details = panelDetails[event.action];
  const Icon = event.error ? CircleAlert : details.icon;

  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex justify-end bg-transparent" role="presentation">
      <section role="region" aria-label={details.title} className={`pointer-events-auto flex h-full w-full flex-col border-l border-slate-200 bg-white p-6 shadow-2xl sm:p-8 ${event.action === 'sources:openEmail' ? 'max-w-6xl' : 'max-w-md'}`}>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className={`flex size-10 items-center justify-center rounded-lg ${event.error ? 'bg-rose-50 text-rose-600' : 'bg-indigo-50 text-indigo-600'}`}>
              <Icon size={20} />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">{details.title}</h2>
              <p className="mt-1 text-sm leading-5 text-slate-500">{event.error?.message ?? details.description}</p>
            </div>
          </div>
          <button type="button" onClick={closePanel} aria-label="Close Rowboat panel" className="p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X size={18} />
          </button>
        </div>

        {event.action === 'integrations:openConnections' && (
          <Suspense fallback={<div className="mt-8 text-sm text-slate-500" role="status">Loading connected services…</div>}>
            <div
              role="region"
              aria-label="Connected account status and controls"
              className="mt-5 max-h-[calc(100vh-8rem)] overflow-y-auto pr-1"
            >
              <ConnectedAccountsSettings dialogOpen />
            </div>
          </Suspense>
        )}

        {event.action === 'integrations:open' && (
          <div className="mt-8 space-y-3">
            <button
              type="button"
              onClick={() => void window.rowboat.sources.openEmail()}
              className="flex w-full items-center gap-3 rounded-xl border border-slate-200 p-4 text-left hover:border-indigo-300 hover:bg-indigo-50/50"
            >
              <Mail size={18} className="text-indigo-600" />
              <span>
                <span className="block text-sm font-semibold text-slate-900">Email</span>
                <span className="mt-1 block text-xs text-slate-500">Open your mailbox and use Ask Mail with per-message send approval.</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => void window.rowboat.integrations.openConnections()}
              className="flex w-full items-center gap-3 rounded-xl border border-slate-200 p-4 text-left hover:border-indigo-300 hover:bg-indigo-50/50"
            >
              <Plug size={18} className="text-indigo-600" />
              <span>
                <span className="block text-sm font-semibold text-slate-900">Connected accounts</span>
                <span className="mt-1 block text-xs text-slate-500">Manage Google, Microsoft, Slack, Fireflies, and other available services.</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => void window.rowboat.integrations.openMcp()}
              className="flex w-full items-center gap-3 rounded-xl border border-slate-200 p-4 text-left hover:border-indigo-300 hover:bg-indigo-50/50"
            >
              <Server size={18} className="text-indigo-600" />
              <span>
                <span className="block text-sm font-semibold text-slate-900">MCP servers</span>
                <span className="mt-1 block text-xs text-slate-500">Configure Rowboat’s existing MCP server connections.</span>
              </span>
            </button>
          </div>
        )}

        {event.action === 'sources:openEmail' && !event.error && (
          <Suspense fallback={<p role="status" className="mt-5 text-sm text-slate-500">Loading email…</p>}>
            <div className="mt-5 flex min-h-0 flex-1 flex-col overflow-hidden">
              <EmailView />
            </div>
          </Suspense>
        )}

        {event.message && !isSupportAction && (
          <div className="mt-8 border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
            {event.message}
          </div>
        )}

        {isSupportAction && !event.error && !supportMailboxReady && (
          <p role="status" className="mt-5 text-sm text-slate-500">Checking support connections…</p>
        )}
        {isSupportAction && !event.error && supportMailboxReady && <>
          {history.storageError && <p role="alert" className="mt-3 text-xs text-amber-700">{history.storageError}</p>}
          {history.loading ? <p role="status" className="mt-5 text-sm text-slate-500">Loading chat history…</p> : history.error ? (
            <div role="alert" className="mt-5 text-sm text-rose-700">
              <p>{history.error}</p>
              <button type="button" onClick={history.retry} className="mt-2 underline">Retry chat history</button>
            </div>
          ) : <>
            <SupportChatHistory
              key={supportScope}
              sessions={history.sessions}
              sessionId={history.sessionId}
              onSelect={selectConversation}
              onNew={() => selectConversation(null)}
              onRename={history.rename}
              onDelete={async (sessionId) => {
                setEvent((current) => current ? { ...current, action: 'support:open', message: undefined } : current);
                await history.remove(sessionId);
              }}
            />
            <Suspense fallback={<div className="mt-5 text-sm text-slate-500" role="status">Loading support assistant…</div>}>
              <RowboatSupportAssistant
                key={`${supportScope}:${history.sessionId ?? 'new'}`}
                mailAccountEmail={supportMailbox.email}
                mailConnectionError={supportMailbox.error}
                context={event.context ?? { screen: 'FinGage' }}
                initialMessage={event.action === 'support:send' ? event.message : undefined}
                sessionId={history.sessionId}
                onSessionCreated={history.remember}
                onMessageSent={(text) => {
                  history.suggestTitle(text);
                  setEvent((current) => current === event && current.action === 'support:send' ? { ...current, action: 'support:open', message: undefined } : current);
                }}
              />
            </Suspense>
          </>}
        </>}

        {event.context && !isSupportAction && (
          <dl className="mt-8 space-y-3 border-t border-slate-100 pt-6 text-sm">
            <div className="flex justify-between gap-4"><dt className="text-slate-500">Current screen</dt><dd className="font-semibold text-slate-900">{event.context.screen}</dd></div>
            {event.context.recordType && <div className="flex justify-between gap-4"><dt className="text-slate-500">Selected record</dt><dd className="font-semibold text-slate-900">{event.context.recordType}</dd></div>}
          </dl>
        )}
      </section>
    </div>
  );
}