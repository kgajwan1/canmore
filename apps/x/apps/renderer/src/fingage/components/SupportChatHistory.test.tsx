import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionIndexEntry } from '@x/shared/src/sessions';
import { SupportChatHistory } from './SupportChatHistory';

const sessions: SessionIndexEntry[] = [{
  sessionId: 'chat-1', title: 'Inventory question', createdAt: '2026-11-01T12:00:00Z', updatedAt: '2026-11-01T12:00:00Z', turnCount: 1, latestTurnStatus: 'completed',
}];
function setup() {
  const callbacks = { onNew: vi.fn(), onSelect: vi.fn(), onRename: vi.fn().mockResolvedValue(undefined), onDelete: vi.fn().mockResolvedValue(undefined) };
  render(<SupportChatHistory sessions={sessions} sessionId="chat-1" {...callbacks} />);
  fireEvent.click(screen.getByRole('button', { name: 'Chats (1)' }));
  return callbacks;
}
afterEach(cleanup);

describe('SupportChatHistory', () => {
  it('shows titles, timestamps, search, selection, and a new chat action', () => {
    const callbacks = setup();
    const chat = screen.getByRole('button', { name: /^Inventory question/ });
    expect(chat).toHaveAttribute('aria-current', 'true');
    expect(chat.querySelector('time')).toHaveAttribute('datetime', sessions[0].updatedAt);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search chats' }), { target: { value: 'missing' } });
    expect(screen.getByText('No matching chats.')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search chats' }), { target: { value: 'INVENTORY' } });
    fireEvent.click(screen.getByRole('button', { name: /^Inventory question/ }));
    expect(callbacks.onSelect).toHaveBeenCalledWith('chat-1');
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(callbacks.onNew).toHaveBeenCalledOnce();
  });

  it('renames through an inline form and rejects blank titles', async () => {
    const callbacks = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Rename Inventory question' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Conversation title' }), { target: { value: ' ' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Conversation title' }), { target: { value: 'Stock follow-up' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(callbacks.onRename).toHaveBeenCalledWith('chat-1', 'Stock follow-up'));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Conversation title' })).not.toBeInTheDocument());
  });

  it('requires confirmation before permanent deletion and supports cancellation', async () => {
    const callbacks = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Inventory question' }));
    expect(callbacks.onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep conversation' }));
    expect(screen.queryByRole('button', { name: 'Delete conversation' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Inventory question' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete conversation' }));
    await waitFor(() => expect(callbacks.onDelete).toHaveBeenCalledWith('chat-1'));
  });

  it('shows mutation failures without pretending the conversation was deleted', async () => {
    const callbacks = setup();
    callbacks.onDelete.mockRejectedValueOnce(new Error('Conversation is busy'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Inventory question' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete conversation' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Conversation is busy');
    expect(screen.getByRole('button', { name: /^Inventory question/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete conversation' })).toBeEnabled();
  });
});
