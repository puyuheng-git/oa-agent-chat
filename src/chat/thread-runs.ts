import { attentionRank, type ThreadAttention } from './thread-attention'

export type ThreadRunStatus = 'running' | 'waiting_confirm' | 'failed'

export function statusRank(status: ThreadRunStatus | undefined): number {
  if (status === 'running') {
    return 0
  }
  if (status === 'waiting_confirm' || status === 'failed') {
    return 1
  }
  return 2
}

function combinedRank(
  status: ThreadRunStatus | undefined,
  attention: ThreadAttention | undefined,
): number {
  const byRun = statusRank(status)
  if (byRun < 2) return byRun
  const ar = attentionRank(attention)
  return ar + 1
}

export function sortConversationsByRunStatus<T extends { id: string }>(
  items: T[],
  statusById: Record<string, ThreadRunStatus | undefined>,
  attentionById: Record<string, ThreadAttention> = {},
): T[] {
  const decorated = items.map((item, index) => ({
    item,
    index,
    rank: combinedRank(statusById[item.id], attentionById[item.id]),
  }))
  decorated.sort((a, b) => {
    if (a.rank !== b.rank) {
      return a.rank - b.rank
    }
    return a.index - b.index
  })
  return decorated.map((d) => d.item)
}

const WAITING_AGENT_STATUSES = new Set(['waiting_input', 'waiting_approval'])

export function deriveThreadRunStatus(input: {
  streaming?: boolean
  sending?: boolean
  replyType?: string | null
  agentStatus?: string | null
}): ThreadRunStatus | undefined {
  if (input.sending === true || input.streaming === true) {
    return 'running'
  }
  const replyType = input.replyType
  const agentStatus = input.agentStatus
  if (replyType === 'confirmation_pending') {
    return 'waiting_confirm'
  }
  if (agentStatus != null && WAITING_AGENT_STATUSES.has(agentStatus)) {
    return 'waiting_confirm'
  }
  if (replyType === 'error') {
    return 'failed'
  }
  if (agentStatus === 'failed') {
    return 'failed'
  }
  return undefined
}