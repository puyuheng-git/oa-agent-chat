import { describe, expect, it } from 'vitest'
import { formatPageAttachLabel } from './page-attach-label'

describe('formatPageAttachLabel', () => {
  it('joins menu path', () => {
    expect(formatPageAttachLabel(['合同管理', '合同列表'], '忽略')).toBe('合同管理 / 合同列表')
  })
  it('falls back to title', () => {
    expect(formatPageAttachLabel([], '报销单')).toBe('报销单')
    expect(formatPageAttachLabel(undefined, '报销单')).toBe('报销单')
  })
  it('falls back to default', () => {
    expect(formatPageAttachLabel([], '  ')).toBe('当前 OA 页面')
  })
})