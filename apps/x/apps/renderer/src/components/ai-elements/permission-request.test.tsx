import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PermissionRequest } from './permission-request'

const toolCall = {
  type: 'tool-call' as const,
  toolCallId: 'send-1',
  toolName: 'gmail_send_mail',
  arguments: {
    accountEmail: 'owner@example.com',
    to: 'recipient@example.com',
    subject: 'Supplier update',
    bodyText: 'Please confirm the revised delivery date.',
  },
}

afterEach(cleanup)

describe('Gmail send approval', () => {
  it('shows the exact sending account, recipients, subject, and body before approval', () => {
    const approve = vi.fn()
    render(<PermissionRequest toolCall={toolCall} onApprove={approve} />)
    expect(screen.getByText('Send this email?')).toBeInTheDocument()
    expect(screen.getByText('Email to send — review account, recipients, subject, and body')).toBeInTheDocument()
    const payload = screen.getByText(/Please confirm the revised delivery date/)
    expect(payload).toHaveTextContent('owner@example.com')
    expect(payload).toHaveTextContent('recipient@example.com')
    expect(payload).toHaveTextContent('Supplier update')
    expect(approve).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Send email' }))
    expect(approve).toHaveBeenCalledOnce()
  })

  it('allows denial but offers no session-wide or permanent send authorization', () => {
    const deny = vi.fn()
    render(<PermissionRequest toolCall={toolCall} onDeny={deny} onApproveAlways={vi.fn()} onApproveSession={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Allow for Session' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Always Allow' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: "Don't send" }))
    expect(deny).toHaveBeenCalledOnce()
  })

  it('preserves generic tool approval controls', () => {
    render(<PermissionRequest toolCall={{ ...toolCall, toolName: 'some_other_tool' }} />)
    expect(screen.getByRole('button', { name: 'Allow' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Deny' })).toBeInTheDocument()
    expect(screen.queryByText('Arguments')).not.toBeInTheDocument()
  })
})
