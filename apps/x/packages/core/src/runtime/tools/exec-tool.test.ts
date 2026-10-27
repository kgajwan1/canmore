import { describe, expect, it, vi } from 'vitest';
import { withUseCase } from '../../analytics/use_case.js';
import { getGmailCaller } from '../../knowledge/gmail-request-log.js';
import { InMemoryAbortRegistry } from '../turns/abort-registry.js';
import { execTool, type ToolContext } from './exec-tool.js';

vi.mock('./catalog.js', () => ({ BuiltinTools: {
    'app-navigation': { execute: async () => getGmailCaller() },
    gmail_search_mail: { execute: async () => getGmailCaller() },
} }));
vi.mock('../../mcp/mcp.js', () => ({ executeTool: vi.fn() }));

const context: ToolContext = { runId: 'turn-1', sessionId: 'session-1', toolCallId: 'call-1', signal: new AbortController().signal, abortRegistry: new InMemoryAbortRegistry(), publish: async () => undefined };

describe('Gmail tool request attribution', () => {
    it('tags normal chat email view reads with turn/session/tool correlation', async () => {
        await expect(execTool({ type: 'builtin', name: 'app-navigation' }, { action: 'read-view', view: 'email' }, context)).resolves.toEqual({ callerCategory: 'chat_read_view', runId: 'turn-1', sessionId: 'session-1', toolCallId: 'call-1' });
    });
    it.each([['fingage_support', 'support'], ['ask_mail', 'ask_mail'], [undefined, 'chat_gmail_tool']])('tags native mail tools for use case %s', async (subUseCase, callerCategory) => {
        await expect(withUseCase({ useCase: 'copilot_chat', subUseCase }, () => execTool({ type: 'builtin', name: 'gmail_search_mail' }, {}, context))).resolves.toMatchObject({ callerCategory, runId: 'turn-1' });
    });
    it('does not assign a mail category to non-email navigation', async () => {
        await expect(execTool({ type: 'builtin', name: 'app-navigation' }, { action: 'open-view', view: 'home' }, context)).resolves.toBeUndefined();
    });
});
