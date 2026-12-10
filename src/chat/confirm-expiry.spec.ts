import { describe, expect, it } from 'vitest'
import { isConfirmationExpired, parseExpireAtMs } from './confirm-expiry'

describe('confirm-expiry', () => {
  it('parses expire_at', () => {
    const ms = parseExpireAtMs('2026-12-10T06:00:00.000Z')
    expect(ms).toBe(Date.parse('2026-12-10T06:00:00.000Z'))
    expect(parseExpireAtMs('')).toBeNull()
    expect(parseExpireAtMs('not-a-date')).toBeNull()
  })

  it('expired when now past expire_at', () => {
    const expire = '2026-12-10T06:00:00.000Z'
    expect(isConfirmationExpired(expire, Date.parse('2026-12-10T05:59:59.000Z'))).toBe(false)
    expect(isConfirmationExpired(expire, Date.parse('2026-12-10T06:00:00.000Z'))).toBe(true)
    expect(isConfirmationExpired(expire, Date.parse('2026-12-10T06:00:01.000Z'))).toBe(true)
  })

  it('missing expire_at is not expired', () => {
    expect(isConfirmationExpired(undefined, Date.now())).toBe(false)
  })
})
