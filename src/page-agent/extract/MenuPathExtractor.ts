const SKIP_CRUMBS = new Set(['首页', 'Home'])
const ATTR_SEPARATOR = /[/＞>]+/
/** Layui 等面包屑里仅作分隔的 span 文本（/、>、＞） */
const SEPARATOR_ONLY = /^[/＞>]+$/
const CRUMB_SELECTOR = [
  '.breadcrumb a',
  '.breadcrumb span',
  '.layui-breadcrumb a',
  '.layui-breadcrumb span',
  'nav[aria-label="面包屑"] a',
  'nav[aria-label="面包屑"] span',
].join(', ')

/**
 * 从 DOM 启发式提取菜单/面包屑路径。
 * 优先 `data-oa-menu-path`，否则常见面包屑选择器。
 */
export function extractMenuPath(doc: Document): string[] {
  const attrEl = doc.querySelector('[data-oa-menu-path]')
  if (attrEl) {
    const raw = attrEl.getAttribute('data-oa-menu-path') || ''
    const fromAttr = normalizeSegments(raw.split(ATTR_SEPARATOR))
    if (fromAttr.length) return fromAttr
  }

  const nodes = doc.querySelectorAll(CRUMB_SELECTOR)
  const texts: string[] = []
  for (const node of Array.from(nodes)) {
    texts.push((node.textContent || '').replace(/\s+/g, ' ').trim())
  }
  return normalizeSegments(texts)
}

function normalizeSegments(parts: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const part of parts) {
    const text = String(part || '').replace(/\s+/g, ' ').trim()
    if (!text || SKIP_CRUMBS.has(text) || SEPARATOR_ONLY.test(text)) continue
    if (seen.has(text)) continue
    seen.add(text)
    out.push(text)
  }
  return out
}
