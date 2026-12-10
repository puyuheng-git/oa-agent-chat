import { describe, expect, it } from 'vitest'
import type { PageSnapshot } from '../page-agent/types'
import { snapshotToModelMarkdown } from './page-snapshot-md'

const base: PageSnapshot = {
  page: {
    title: '测试页',
    url: 'http://example.test/page',
    capturedAt: '2026-01-01T00:00:00.000Z',
    contentSource: 'tabs-panel.selected',
  },
  content: { text: '', truncated: false },
  elements: [],
  tables: [],
  dialogs: [],
  meta: { dirty: false, elementCount: 0, truncated: false },
}

describe('snapshotToModelMarkdown', () => {
  it('默认范围为整页，且输出只读提示', () => {
    const md = snapshotToModelMarkdown(base)
    expect(md).toContain('只读上下文')
    expect(md).toContain('- 范围: 整页')
    expect(md).toContain('- 标题: 测试页')
  })

  it('表格全量行列，管道符仅做 Markdown 转义', () => {
    const snapshot: PageSnapshot = {
      ...base,
      content: {
        text: '姓名 张三 列A 1|2 列B 3|4',
        truncated: false,
      },
      tables: [
        {
          name: '员工',
          headers: ['姓名', '列A'],
          rows: [
            ['张三', '1|2'],
            ['李四', 'x'],
          ],
        },
      ],
    }
    const md = snapshotToModelMarkdown(snapshot)
    expect(md).toContain('## 表格：员工（共 2 行）')
    expect(md).toContain('| 姓名 | 列A |')
    expect(md).toContain('| 张三 | 1\\|2 |')
    expect(md).toContain('| 李四 | x |')
    expect(md.split('| 李四 | x |').length).toBe(2)
  })

  it('正文去重：已出现在表/控件中的片段不进入其他说明', () => {
    const snapshot: PageSnapshot = {
      ...base,
      content: {
        text: '保存 姓名 张三 顶部说明文字',
        truncated: false,
      },
      elements: [
        {
          ref: 'e1',
          role: 'button',
          name: '保存',
          tag: 'button',
          visible: true,
          enabled: true,
        },
        {
          ref: 'e2',
          role: 'textbox',
          name: '姓名',
          tag: 'input',
          visible: true,
          enabled: true,
          value: '张三',
        },
      ],
    }
    const md = snapshotToModelMarkdown(snapshot)
    expect(md).toContain('## 可操作控件')
    expect(md).toContain('- [e1] button 保存')
    expect(md).toContain('## 其他说明')
    expect(md).toContain('顶部说明文字')
    expect(md).not.toMatch(/## 其他说明[\s\S]*保存/)
    expect(md).not.toMatch(/## 其他说明[\s\S]*姓名/)
    expect(md).not.toMatch(/## 其他说明[\s\S]*张三/)
  })

  it('残余为空时不输出其他说明', () => {
    const snapshot: PageSnapshot = {
      ...base,
      content: { text: '仅保存', truncated: false },
      elements: [
        {
          ref: 'e1',
          role: 'button',
          name: '仅保存',
          tag: 'button',
          visible: true,
          enabled: true,
        },
      ],
    }
    const md = snapshotToModelMarkdown(snapshot)
    expect(md).not.toContain('## 其他说明')
  })

  it('输出弹层节且弹层文案参与去重', () => {
    const snapshot: PageSnapshot = {
      ...base,
      content: { text: '是否删除 确定', truncated: false },
      dialogs: [
        {
          name: '确认',
          text: '是否删除？',
          elements: [
            {
              ref: 'd1',
              role: 'button',
              name: '确定',
              tag: 'button',
              visible: true,
              enabled: true,
            },
          ],
        },
      ],
    }
    const md = snapshotToModelMarkdown(snapshot)
    expect(md).toContain('## 弹层')
    expect(md).toContain('### 确认')
    expect(md).toContain('是否删除？')
    expect(md).toContain('- [d1] button 确定')
    expect(md).not.toContain('## 其他说明')
  })

  it('scope selection 时范围文案为选区', () => {
    const md = snapshotToModelMarkdown(base, { scope: 'selection' })
    expect(md).toContain('- 范围: 选区')
  })

  it('有 menuPath 时在标题后输出菜单路径行', () => {
    const snapshot: PageSnapshot = {
      ...base,
      page: { ...base.page, menuPath: ['合同管理', '合同列表'] },
    }
    const md = snapshotToModelMarkdown(snapshot)
    expect(md).toContain('- 菜单路径: 合同管理 / 合同列表')
    expect(md.indexOf('- 标题: 测试页')).toBeGreaterThan(-1)
    expect(md.indexOf('- 菜单路径:')).toBeGreaterThan(md.indexOf('- 标题:'))
  })

  it('无 menuPath 时不输出菜单路径行', () => {
    const md = snapshotToModelMarkdown(base)
    expect(md).not.toContain('菜单路径')
  })
})