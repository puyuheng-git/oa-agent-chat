/** 确认卡过期判定（与后端 confirm expire_at 对齐）。 */

export function parseExpireAtMs(expireAt?: string | null): number | null {
  if (expireAt == null || String(expireAt).trim() === '') return null
  const ms = Date.parse(String(expireAt))
  return Number.isFinite(ms) ? ms : null
}

export function isConfirmationExpired(
  expireAt?: string | null,
  nowMs: number = Date.now(),
): boolean {
  const ms = parseExpireAtMs(expireAt)
  if (ms == null) return false
  return ms <= nowMs
}
