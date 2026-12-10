import { describe, expect, it } from 'vitest'
import { withSessionGate } from './session-gate'

describe('withSessionGate', () => {
  it('第二个操作要等第一个结束后才开始', async () => {
    const order: string[] = []
    let finishFirst: () => void = () => {}
    const firstDone = new Promise<void>((resolve) => {
      finishFirst = resolve
    })
    const first = withSessionGate(async () => {
      order.push('first-start')
      await firstDone
      order.push('first-end')
    })
    let secondStarted = false
    const second = withSessionGate(async () => {
      secondStarted = true
      order.push('second-start')
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(order).toEqual(['first-start'])
    expect(secondStarted).toBe(false)
    finishFirst()
    await first
    await second
    expect(order).toEqual(['first-start', 'first-end', 'second-start'])
  })

  it('前一个失败后，后面的操作仍会执行', async () => {
    const order: string[] = []
    const first = withSessionGate(async () => {
      order.push('first')
      throw new Error('boom')
    })
    const second = withSessionGate(async () => {
      order.push('second')
    })
    await expect(first).rejects.toThrow('boom')
    await second
    expect(order).toEqual(['first', 'second'])
  })
})
