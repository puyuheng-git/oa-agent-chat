import { describe, expect, it } from 'vitest'
import {
  deriveThreadRunStatus,
  sortConversationsByRunStatus,
  statusRank,
} from './thread-runs'

describe('deriveThreadRunStatus', () => {
  it('streaming / sending => running', () => {
    expect(deriveThreadRunStatus({ streaming: true })).toBe('running')
    expect(deriveThreadRunStatus({ sending: true })).toBe('running')
  })
  it('confirmation / waiting => waiting_confirm', () => {
    expect(deriveThreadRunStatus({ replyType: 'confirmation_pending' })).toBe('waiting_confirm')
    expect(deriveThreadRunStatus({ agentStatus: 'waiting_approval' })).toBe('waiting_confirm')
    expect(deriveThreadRunStatus({ agentStatus: 'waiting_input' })).toBe('waiting_confirm')
  })
  it('error / failed => failed', () => {
    expect(deriveThreadRunStatus({ replyType: 'error' })).toBe('failed')
    expect(deriveThreadRunStatus({ agentStatus: 'failed' })).toBe('failed')
  })
  it('streaming wins over waiting', () => {
    expect(
      deriveThreadRunStatus({
        streaming: true,
        replyType: 'confirmation_pending',
      }),
    ).toBe('running')
  })
  it('idle => undefined', () => {
    expect(deriveThreadRunStatus({ replyType: 'markdown' })).toBeUndefined()
  })
})

describe('sortConversationsByRunStatus', () => {
  it('running first, then confirm/failed, then others; stable within group', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }]
    const status = {
      b: 'failed' as const,
      c: 'running' as const,
      d: 'waiting_confirm' as const,
      e: 'running' as const,
    }
    const sorted = sortConversationsByRunStatus(items, status)
    expect(sorted.map((x) => x.id)).toEqual(['c', 'e', 'b', 'd', 'a'])
  })
})

describe('statusRank', () => {
  it('orders ranks', () => {
    expect(statusRank('running')).toBeLessThan(statusRank('failed'))
    expect(statusRank('waiting_confirm')).toBe(statusRank('failed'))
    expect(statusRank(undefined)).toBeGreaterThan(statusRank('failed'))
  })
})