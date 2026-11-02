import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupportKnowledgeNotes } from './SupportKnowledgeNotes';

const invoke = vi.fn();
const props = { sessionId: 'session-a', businessId: 'business-a', accountEmail: 'a@example.test' };

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'fingage:knowledgeList') return { notes: [{ sourceRef: 'People/Alice.md', title: 'Alice', shared: false }], totalMatches: 1, nextOffset: null };
    if (channel === 'fingage:knowledgePreview') return {
      sourceRef: 'People/Alice.md', title: 'Alice', fileModifiedAt: '2026-10-01T00:00:00Z', text: '# Alice\nPrivate relationship history', previewId: 'review-1',
    };
    return { success: true };
  });
  Object.defineProperty(window, 'ipc', { configurable: true, value: { invoke } });
});
afterEach(cleanup);

async function browse() {
  fireEvent.click(screen.getByText('Knowledge notes shared with Support'));
  fireEvent.click(screen.getByRole('button', { name: 'Browse notes' }));
  await screen.findByRole('button', { name: 'Review' });
}

describe('SupportKnowledgeNotes', () => {
  it('does not list, read, or share notes merely by opening Support', () => {
    render(<SupportKnowledgeNotes {...props} />);
    expect(invoke).not.toHaveBeenCalled();
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
  });

  it('requires an explicit full-text review and confirmation before sharing a note', async () => {
    render(<SupportKnowledgeNotes {...props} />);
    await browse();
    expect(invoke).toHaveBeenCalledWith('fingage:supportContextSet', props);
    expect(invoke).toHaveBeenCalledWith('fingage:knowledgeList', { sessionId: props.sessionId, query: '', offset: 0 });
    expect(invoke.mock.calls.some(([channel]) => channel === 'fingage:knowledgeShare')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(await screen.findByText(/Private relationship history/)).toBeInTheDocument();
    expect(screen.getByText(/configured AI provider/)).toBeInTheDocument();
    expect(screen.getByText(/removing access cannot erase text/)).toBeInTheDocument();
    expect(invoke.mock.calls.some(([channel]) => channel === 'fingage:knowledgeShare')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Share this reviewed note with Support' }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('fingage:knowledgeShare', { sessionId: props.sessionId, previewId: 'review-1' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Knowledge note review' })).not.toBeInTheDocument());
  });

  it('cancels review without sharing or sending email', async () => {
    render(<SupportKnowledgeNotes {...props} />);
    await browse();
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel review' }));
    expect(screen.queryByText(/Private relationship history/)).not.toBeInTheDocument();
    expect(invoke.mock.calls.some(([channel]) => channel === 'fingage:knowledgeShare' || channel === 'gmail:sendReply')).toBe(false);
  });

  it('reports changed-note or account failures rather than claiming a share succeeded', async () => {
    render(<SupportKnowledgeNotes {...props} />);
    await browse();
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    await screen.findByRole('button', { name: 'Share this reviewed note with Support' });
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation((channel, payload) => channel === 'fingage:knowledgeShare'
      ? Promise.reject(new Error('The note changed. Review its current contents before sharing it.')) : original(channel, payload));
    fireEvent.click(screen.getByRole('button', { name: 'Share this reviewed note with Support' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The note changed');
  });

  it('paginates the human-only index and revokes future tool access', async () => {
    invoke.mockImplementation(async (channel: string) => channel === 'fingage:knowledgeList'
      ? { notes: [{ sourceRef: 'People/Alice.md', title: 'Alice', shared: true }], totalMatches: 21, nextOffset: 20 }
      : { success: true });
    render(<SupportKnowledgeNotes {...props} />);
    await browse();
    fireEvent.click(screen.getByRole('button', { name: 'Remove access' }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('fingage:knowledgeRevoke', { sessionId: props.sessionId, sourceRef: 'People/Alice.md' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next notes' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Next notes' }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('fingage:knowledgeList', { sessionId: props.sessionId, query: '', offset: 20 }));
  });
});
