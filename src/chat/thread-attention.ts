export type ThreadAttention = 'done' | 'failed'

export function markThreadAttention(
  map: Record<string, ThreadAttention>,
  threadId: string,
  kind: ThreadAttention,
  activeConversationId: string,
): Record<string, ThreadAttention> {
  if (!threadId || threadId === activeConversationId) return map
  if (map[threadId] === kind) return map
  return { ...map, [threadId]: kind }
}

export function clearThreadAttention(
  map: Record<string, ThreadAttention>,
  threadId: string,
): Record<string, ThreadAttention> {
  if (!threadId || !(threadId in map)) return map
  const next = { ...map }
  delete next[threadId]
  return next
}

export function countThreadAttentions(map: Record<string, ThreadAttention>): {
  doneCount: number
  failedCount: number
} {
  let doneCount = 0
  let failedCount = 0
  for (const v of Object.values(map)) {
    if (v === 'done') doneCount += 1
    else if (v === 'failed') failedCount += 1
  }
  return { doneCount, failedCount }
}

export function attentionRank(attention: ThreadAttention | undefined): number {
  if (attention === 'failed') return 0
  if (attention === 'done') return 1
  return 2
}