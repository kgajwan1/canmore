import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatEmptyState } from './chat-empty-state'

vi.mock('@/components/tool-connections-card', () => ({ ToolConnectionsCard: () => <div>General connections</div> }))
afterEach(cleanup)

describe('mail chat empty state', () => {
  it('offers only mail starters and explains send approval', () => {
    render(<ChatEmptyState variant="mail" onPickPrompt={vi.fn()} />)
    expect(screen.getByText('How can I help with your mail?')).toBeInTheDocument()
    expect(screen.getByText('Search, read, or draft. Sending always needs your approval.')).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(3)
    expect(screen.queryByText('Set up a background agent')).not.toBeInTheDocument()
    expect(screen.queryByText('Research a topic')).not.toBeInTheDocument()
    expect(screen.queryByText('General connections')).not.toBeInTheDocument()
  })

  it('fills a starter prompt rather than submitting or sending an email', () => {
    const pick = vi.fn()
    render(<ChatEmptyState variant="mail" onPickPrompt={pick} />)
    fireEvent.click(screen.getByRole('button', { name: /Draft a reply/ }))
    expect(pick).toHaveBeenCalledExactlyOnceWith('Help me draft a reply to the open email. Do not send it yet.')
  })

  it('preserves default and code empty states', () => {
    const view = render(<ChatEmptyState onPickPrompt={vi.fn()} />)
    expect(screen.getByText('What are we working on?')).toBeInTheDocument()
    expect(screen.getByText('General connections')).toBeInTheDocument()
    view.rerender(<ChatEmptyState variant="code" onPickPrompt={vi.fn()} />)
    expect(screen.getByText('What should we build together?')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
