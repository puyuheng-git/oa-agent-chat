import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { csvToPreviewHtml, xlsxToPreviewHtml } from './office-local-preview'

describe('xlsxToPreviewHtml', () => {
  it('renders first sheet as table html with full cell text', () => {
    const wb = XLSX.utils.book_new()
    const long = '很长很长很长很长很长很长很长的单元格内容用于完整展示'
    const sheet = XLSX.utils.aoa_to_sheet([
      ['姓名', '备注'],
      ['张三', long],
    ])
    XLSX.utils.book_append_sheet(wb, sheet, '明细')
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array
    const html = xlsxToPreviewHtml(buf)
    expect(html).toContain('明细')
    expect(html).toContain('姓名')
    expect(html).toContain('张三')
    expect(html).toContain(long)
    expect(html).toContain('<table')
  })
})

describe('csvToPreviewHtml', () => {
  it('renders csv as table not raw commas', () => {
    const html = csvToPreviewHtml('姓名,金额\n张三,"1,234"\n')
    expect(html).toContain('<table')
    expect(html).toContain('姓名')
    expect(html).toContain('张三')
    expect(html).toContain('1,234')
    expect(html).not.toMatch(/>姓名,金额</)
  })
})
