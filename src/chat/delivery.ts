import { primaryReplyBlock, replyDataBlocks, type Reply } from './api'
import { inferPreviewKind } from './preview-file'
import type { AgentTask, ArtifactFile, DeliverySummary } from './types'

/** 回答内文件名下载锚点前缀；点击时拦截并走鉴权下载。 */
export const EXPORT_DOWNLOAD_HASH_PREFIX = '#ds-export:'

/** 把加粗文件名换成可点下载的 Markdown 链接（票据仅放 hash，不进可见文案）。 */
export function linkifyExportFilename(content: string, filename: string, ticket: string): string {
  const name = (filename || '').trim()
  const t = (ticket || '').trim()
  if (!content || !name || !t) return content
  const bold = `**${name}**`
  if (!content.includes(bold)) return content
  const href = `${EXPORT_DOWNLOAD_HASH_PREFIX}${encodeURIComponent(t)}`
  return content.split(bold).join(`[${name}](${href})`)
}

/**
 * 去掉历史里「已生成文件 xxx，可下载。」一类套话（前端已有文件卡）。
 * 若正文只剩套话则返回空串。
 */
export function stripExportBoilerplate(content: string, filename?: string): string {
  const raw = (content || '').trim()
  if (!raw) return ''
  const name = (filename || '').trim()
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const patterns = [
    name
      ? new RegExp(
          `^已生成文件\\s*(?:\\*\\*)?${escaped}(?:\\*\\*)?\\s*[，,]?\\s*可下载。?$`,
          'i',
        )
      : /^已生成文件\s*(?:\*\*)?.+?(?:\*\*)?\s*[，,]?\s*可下载。?$/i,
    name
      ? new RegExp(
          `^已为你生成文件[：:]?\\s*(?:\\*\\*)?${escaped}(?:\\*\\*)?\\s*[，,]?\\s*可在下方下载。?$`,
          'i',
        )
      : /^已为你生成文件[：:].+?[，,]?\s*可在下方下载。?$/i,
    /^文件已生成[，,]?\s*可在下方下载。?$/i,
  ]
  for (const re of patterns) {
    if (re.test(raw)) return ''
  }
  return content
}

/** 解析回答内导出下载锚点；非本协议返回 null。 */
export function parseExportDownloadHref(href: string): { ticket: string } | null {
  const raw = (href || '').trim()
  if (!raw.startsWith(EXPORT_DOWNLOAD_HASH_PREFIX)) return null
  const ticket = decodeURIComponent(raw.slice(EXPORT_DOWNLOAD_HASH_PREFIX.length)).trim()
  if (!ticket) return null
  return { ticket }
}

export function exportArtifact(reply: Reply | undefined): ArtifactFile | null {
  const file = replyDataBlocks(reply?.data).find((b) => b.kind === 'file')
  if (!file || file.kind !== 'file' || !file.ticket) return null
  const size = file.size_bytes
  const name = file.filename || '导出'
  const lower = name.toLowerCase()
  const kind = inferPreviewKind(name)
  const formatLabel = lower.includes('.') ? lower.split('.').pop()!.toUpperCase() : 'FILE'
  return {
    id: file.ticket,
    name,
    kind,
    sizeLabel: typeof size === 'number' && size > 0 ? `${Math.max(1, Math.round(size / 1024))} KB` : formatLabel,
    status: 'ready',
    previewable: true,
    exportTicket: file.ticket,
  }
}

/** 从真实 Reply 结构化数据生成交付摘要；无数据时返回 null。 */
export function deliveryFromReply(reply: Reply | undefined): DeliverySummary | null {
  const data = primaryReplyBlock(reply?.data)
  if (!data) return null
  if (data.kind === 'table') {
    const n = data.total ?? data.items.length
    return {
      title: data.title || '查询结果已就绪',
      highlights: [
        { label: '记录数', value: `已查询 ${n} 条` },
        { label: '工具', value: data.tool || '—' },
        ...(reply?.chain?.length ? [{ label: '调用链', value: reply.chain.join(' → ') }] : []),
      ],
      mock: false,
      hasStructuredData: true,
    }
  }
  if (data.kind === 'file') {
    const file = exportArtifact(reply)
    return {
      title: data.filename || '文件已生成',
      highlights: [
        { label: '文件', value: data.filename || '导出' },
        { label: '格式', value: (data.filename || '').split('.').pop()?.toUpperCase() || '文件' },
      ],
      mock: false,
      hasStructuredData: false,
      artifacts: file ? [file] : [],
    }
  }
  if (data.kind === 'record') {
    return {
      title: data.title || '详情已就绪',
      highlights: [
        { label: '结果', value: '已获取 1 条详情' },
        { label: '工具', value: data.tool || '—' },
      ],
      mock: false,
      hasStructuredData: true,
    }
  }
  return null
}

/** 演示模式：从 Mock 任务生成交付摘要，必须带 mock: true。 */
export function deliveryFromMockTask(task: AgentTask | null): DeliverySummary | null {
  if (!task?.mock) return null
  if (task.status !== 'completed' && task.status !== 'waiting_approval') return null
  const toolOk = task.tools.filter((t) => t.status === 'succeeded').length
  const highlights = [
    { label: '步骤', value: `已完成 ${task.steps.filter((s) => s.status === 'completed').length} / ${task.steps.length}` },
    { label: '工具', value: toolOk ? `成功调用 ${toolOk} 个工具` : '暂无成功工具调用' },
  ]
  if (task.artifacts.length) {
    highlights.push({ label: '文件', value: `已生成 ${task.artifacts.length} 个文件` })
  }
  if (task.approvals.some((a) => a.status === 'pending')) {
    highlights.push({ label: '审批', value: '有待核实事项，请在右侧处理' })
  }
  return {
    title: '任务交付摘要（演示）',
    highlights,
    mock: true,
    artifacts: task.artifacts.filter((a) => a.status === 'ready'),
    hasStructuredData: false,
  }
}

/** 合并真实与演示：优先真实结构化结果；演示仅在无真实数据时补充。 */
export function buildDelivery(reply: Reply | undefined, task: AgentTask | null): DeliverySummary | null {
  const real = deliveryFromReply(reply)
  if (real) {
    if (task?.mock && task.artifacts.length) {
      return { ...real, artifacts: [...(real.artifacts ?? []), ...task.artifacts.filter((a) => a.status === 'ready')] }
    }
    return real
  }
  return deliveryFromMockTask(task)
}
