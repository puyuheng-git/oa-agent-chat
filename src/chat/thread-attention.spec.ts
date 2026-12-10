import { describe, expect, it } from 'vitest'
import {
  attentionRank,
  clearThreadAttention,
  countThreadAttentions,
  markThreadAttention,
} from './thread-attention'

describe('markThreadAttention', () => {
  it('skips when thread is active', () => {
    const map = markThreadAttention({}, 't1', 'done', 't1')
    expect(map).toEqual({})
  })
  it('marks done / failed for inactive thread', () => {
    let map = markThreadAttention({}, 't1', 'done', 't2')
    expect(map).toEqual({ t1: 'done' })
    map = markThreadAttention(map, 't1', 'failed', 't2')
    expect(map).toEqual({ t1: 'failed' })
  })
  it('ignores empty threadId', () => {
    expect(markThreadAttention({}, '', 'done', 't2')).toEqual({})
  })
})

describe('clearThreadAttention', () => {
  it('removes one thread', () => {
    const map = clearThreadAttention({ t1: 'done', t2: 'failed' }, 't1')
    expect(map).toEqual({ t2: 'failed' })
  })
})

describe('countThreadAttentions', () => {
  it('counts done and failed', () => {
    expect(countThreadAttentions({ a: 'done', b: 'failed', c: 'done' })).toEqual({
      doneCount: 2,
      failedCount: 1,
    })
  })
})

describe('attentionRank', () => {
  it('failed before done before none', () => {
    expect(attentionRank('failed')).toBeLessThan(attentionRank('done'))
    expect(attentionRank('done')).toBeLessThan(attentionRank(undefined))
  })
})