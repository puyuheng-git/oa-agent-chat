export type DocumentTimePreset = 'all' | 'today' | '7d' | '30d'

/** 时间预设 → created_from ISO；`all` 不传下界。 */
export function createdFromForPreset(
  preset: DocumentTimePreset,
  now: Date = new Date(),
): string | undefined {
  if (preset === 'all') return undefined
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (preset === '7d') start.setDate(start.getDate() - 6)
  if (preset === '30d') start.setDate(start.getDate() - 29)
  return start.toISOString()
}
