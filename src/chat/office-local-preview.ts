import mammoth from 'mammoth'
import * as XLSX from 'xlsx'

const MAX_PREVIEW_ROWS = 200
const MAX_PREVIEW_COLS = 40

/** 将二维行数据渲染为预览用 HTML 表格（完整单元格文案，自动换行）。 */
export function rowsToPreviewHtml(rows: unknown[][], note: string): string {
  if (!rows.length) return '<p class="office-empty">无数据</p>'
  const clipped = rows.slice(0, MAX_PREVIEW_ROWS).map((row) => {
    const cells = Array.isArray(row) ? row : [row]
    return cells.slice(0, MAX_PREVIEW_COLS).map((c) => escapeHtml(cellText(c)))
  })
  const truncated =
    rows.length > MAX_PREVIEW_ROWS ||
    rows.some((r) => (Array.isArray(r) ? r.length : 1) > MAX_PREVIEW_COLS)
  const noteBits = [note]
  if (truncated) {
    noteBits.push(`仅预览前 ${MAX_PREVIEW_ROWS} 行 / ${MAX_PREVIEW_COLS} 列`)
  }
  const head = `<p class="office-note">${noteBits.map(escapeHtml).join(' · ')}</p>`
  const body = clipped
    .map((cells, i) => {
      const tag = i === 0 ? 'th' : 'td'
      return `<tr>${cells
        .map((c) => {
          const title = c ? ` title="${c}"` : ''
          return `<${tag}${title}>${c || '&nbsp;'}</${tag}>`
        })
        .join('')}</tr>`
    })
    .join('')
  return `${head}<div class="office-table-wrap"><table class="office-table">${body}</table></div>`
}

/** 将 xlsx ArrayBuffer / Uint8Array 转为可嵌入的 HTML 表格（首表）。 */
export function xlsxToPreviewHtml(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  const wb = XLSX.read(bytes, { type: 'array' })
  const name = wb.SheetNames[0]
  if (!name) return '<p class="office-empty">工作簿为空</p>'
  const sheet = wb.Sheets[name]
  const rows = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: '',
    raw: false,
  }) as unknown[][]
  return rowsToPreviewHtml(rows, `工作表「${name}」`)
}

/** 将 CSV 文本解析为表格 HTML（支持引号内逗号）。 */
export function csvToPreviewHtml(text: string): string {
  const raw = (text || '').replace(/^\uFEFF/, '')
  if (!raw.trim()) return '<p class="office-empty">CSV 为空</p>'
  const wb = XLSX.read(raw, { type: 'string', FS: ',', raw: false })
  const name = wb.SheetNames[0]
  if (!name) return '<p class="office-empty">CSV 解析失败</p>'
  const sheet = wb.Sheets[name]
  const rows = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: '',
    raw: false,
  }) as unknown[][]
  return rowsToPreviewHtml(rows, 'CSV 预览')
}

/** 将 docx ArrayBuffer 转为 HTML（mammoth）。 */
export async function docxToPreviewHtml(data: ArrayBuffer): Promise<string> {
  const result = await mammoth.convertToHtml({ arrayBuffer: data })
  const html = (result.value || '').trim()
  if (!html) return '<p class="office-empty">文档无正文内容</p>'
  return `<div class="office-docx">${html}</div>`
}

function cellText(c: unknown): string {
  if (c == null) return ''
  return String(c)
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
