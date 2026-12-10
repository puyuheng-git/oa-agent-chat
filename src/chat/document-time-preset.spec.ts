import { describe, expect, it } from 'vitest'
import { createdFromForPreset } from './document-time-preset'

describe('createdFromForPreset', () => {
  const now = new Date(2026, 11, 10, 15, 30, 0) // local Dec 10 2026

  it('all → undefined', () => {
    expect(createdFromForPreset('all', now)).toBeUndefined()
  })

  it('today → local midnight', () => {
    const iso = createdFromForPreset('today', now)!
    const d = new Date(iso)
    expect(d.getFullYear()).toBe(2026)
    expect(d.getMonth()).toBe(11)
    expect(d.getDate()).toBe(10)
    expect(d.getHours()).toBe(0)
    expect(d.getMinutes()).toBe(0)
  })

  it('7d → 6 days before today at midnight', () => {
    const iso = createdFromForPreset('7d', now)!
    const d = new Date(iso)
    expect(d.getFullYear()).toBe(2026)
    expect(d.getMonth()).toBe(11)
    expect(d.getDate()).toBe(4)
    expect(d.getHours()).toBe(0)
  })

  it('30d → 29 days before today at midnight', () => {
    const iso = createdFromForPreset('30d', now)!
    const d = new Date(iso)
    expect(d.getDate()).toBe(11) // Nov 11
    expect(d.getMonth()).toBe(10)
  })
})
