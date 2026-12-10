// src/chat/preview-file.spec.ts
import { describe, expect, it } from 'vitest'
import {
  canUseOfficeOnline,
  exportDownloadAbsoluteUrl,
  inferPreviewKind,
  isLikelyPublicHttpsUrl,
  officeOnlineViewerUrl,
  previewFromAttachment,
  previewFromDocument,
} from './preview-file'

describe('inferPreviewKind', () => {
  it('maps extensions', () => {
    expect(inferPreviewKind('a.png')).toBe('image')
    expect(inferPreviewKind('a.md')).toBe('markdown')
    expect(inferPreviewKind('a.txt')).toBe('markdown')
    expect(inferPreviewKind('a.pdf')).toBe('pdf')
    expect(inferPreviewKind('a.docx')).toBe('docx')
    expect(inferPreviewKind('a.xlsx')).toBe('xlsx')
    expect(inferPreviewKind('a.bin')).toBe('generic')
  })

  it('classifies .csv before markdown text extensions', () => {
    expect(inferPreviewKind('report.csv')).toBe('csv')
    expect(inferPreviewKind('data.CSV')).toBe('csv')
  })
})

describe('office urls', () => {
  it('builds absolute export url from relative api base', () => {
    const u = exportDownloadAbsoluteUrl('tick-1', 'https://chat.example.com')
    expect(u).toContain('https://')
    expect(u).toContain('/v1/chat/exports/')
    expect(u).toContain(encodeURIComponent('tick-1'))
  })

  it('wraps office online', () => {
    const src = 'https://api.example.com/v1/chat/exports/t1'
    const u = officeOnlineViewerUrl(src)
    expect(u.startsWith('https://view.officeapps.live.com/op/view.aspx?src=')).toBe(true)
    expect(u).toContain(encodeURIComponent(src))
  })

  it('office online disabled by default (内网地址微软拉不到)', () => {
    expect(
      canUseOfficeOnline({
        id: '1',
        name: 'a.xlsx',
        kind: 'xlsx',
        source: 'export',
        exportTicket: 't',
      }),
    ).toBe(false)
    expect(
      canUseOfficeOnline({
        id: '2',
        name: 'a.xlsx',
        kind: 'xlsx',
        source: 'upload',
        fileId: 'f1',
      }),
    ).toBe(false)
  })

  it('classifies public https vs private hosts', () => {
    expect(isLikelyPublicHttpsUrl('https://api.example.com/v1/chat/exports/t')).toBe(true)
    expect(isLikelyPublicHttpsUrl('http://api.example.com/v1/x')).toBe(false)
    expect(isLikelyPublicHttpsUrl('https://localhost/v1/x')).toBe(false)
    expect(isLikelyPublicHttpsUrl('https://192.168.1.8/v1/x')).toBe(false)
  })
})

describe('previewFromDocument', () => {
  it('maps export ticket', () => {
    const p = previewFromDocument({
      file_id: 'f1',
      filename: '报税.xlsx',
      size_bytes: 10,
      origin: 'export',
      ticket: 'tk',
    })
    expect(p.kind).toBe('xlsx')
    expect(p.exportTicket).toBe('tk')
    expect(p.source).toBe('export')
    expect(p.downloadVia).toBe('export')
  })

  it('document download uses document API when no export ticket', () => {
    const p = previewFromDocument({
      file_id: 'f2',
      filename: 'note.md',
      size_bytes: 1,
      origin: 'upload',
    })
    expect(p.downloadVia).toBe('document')
  })
})

describe('previewFromAttachment', () => {
  it('sets owned download path for server file id', () => {
    const p = previewFromAttachment({
      id: 'upl_abc123',
      name: 'pic.png',
      size: 1,
      mime: 'image/png',
      previewUrl: 'blob:http://local/x',
    })
    expect(p.downloadVia).toBe('owned')
    expect(p.fileId).toBe('upl_abc123')
    expect(p.localPreviewUrl).toBe('blob:http://local/x')
  })

  it('skips server fetch for local pending att_ id', () => {
    const p = previewFromAttachment({
      id: 'att_local1',
      name: 'a.xlsx',
      size: 1,
      mime: '',
    })
    expect(p.downloadVia).toBeUndefined()
    expect(p.fileId).toBeUndefined()
    expect(p.kind).toBe('xlsx')
  })
})