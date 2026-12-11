import { ApiError, apiUrl, newIdempotencyKey, request } from '../shared/http'
import { splitWireMessage } from './page-attach'
import { withSessionGate } from './session-gate'

/** 管理后台配置的可用能力，用于欢迎页。 */
export interface SkillMenuItem {
  name: string
  display_name: string
  description: string
  examples: string[]
  /** Skill 首次入库时间（ISO）；欢迎示例只展示近三天新加的。 */
  created_at?: string | null
  /** 该 Skill 依赖 Tool 中最近一次「首次入库」时间（ISO）。 */
  newest_tool_created_at?: string | null
}

export interface ChatSessionInfo {
  ticket: string
  expires_in: number
  display_name: string
  thread_id: string
  /** 员工 OA 账号（开发登录与正式会话均可能返回）。 */
  oa?: string
  skills?: SkillMenuItem[]
  /** 是否支持日常聊天（发布配置允许且有可用模型）。 */
  chat?: boolean
  /** 以下来自后台「配置中心」。 */
  message_max_chars?: number
  poll_interval_seconds?: number
  poll_max_minutes?: number
}

export type DataRow = Record<string, unknown>

export interface DataColumn {
  key: string
  label: string
}

/** 单块结构化结果：列名/字段名来自 Tool 配置，页面不写死业务字段。 */
export type ReplyDataBlock =
  | { kind: 'table'; tool: string; title: string; columns: DataColumn[]; items: DataRow[]; total: number | null }
  | { kind: 'record'; tool: string; title: string; fields: DataColumn[]; item: DataRow }
  | {
      kind: 'file'
      tool: string
      title: string
      filename: string
      ticket: string
      expires_in?: number | null
      size_bytes?: number | null
    }

/** 结构化结果；ReAct 多步可能包成 bundle。 */
export type ReplyData =
  | ReplyDataBlock
  | { kind: 'bundle'; items: ReplyDataBlock[] }
  | null

/** 员工确认卡载荷（行程报销 / 个人 Skill 落盘 / 执行计划等） */
export interface ConfirmationPendingData {
  confirm_kind?: 'skill_pack' | 'agent_plan' | string
  task_id?: string
  token?: string
  expire_at?: string
  /** 计划确认正文（也可在 preview.plan_text） */
  plan_text?: string | null
  preview?: {
    kind?: string
    action?: 'create' | 'update' | string
    name?: string
    description?: string
    skill_md?: string
    pack_id?: number | null
    expense_id?: number
    draft_id?: string | number
    total_amount?: number | string
    plan_text?: string
    risky?: boolean
    steps?: Array<{
      index?: number
      tool?: string
      summary?: string
      side_effect?: boolean
      arg_keys?: string[]
    }>
    message_preview?: string
  }
  /** 确认完成后的回写字段（可选） */
  decision?: 'confirm' | 'reject' | string
  skill?: Record<string, unknown>
}

export interface Reply {
  type: 'markdown' | 'text' | 'error' | 'pending' | 'confirmation_pending'
  content: string
  data: ReplyData | ConfirmationPendingData | null
  error_code?: string
  /** 业务系统随结果返回的提示语 */
  notice?: string
  /** 多步查询依次调用的 Tool */
  chain?: string[]
  /** 同轮多条助手消息（说明 + 文件）；展示时主气泡用 content，后续条拆开 */
  replies?: Reply[]
}

export function isReplyData(data: Reply['data'] | undefined): data is Exclude<ReplyData, null> {
  return !!data && typeof data === 'object' && 'kind' in data
}

const BLOCK_KINDS = new Set(['table', 'record', 'file'])

/** 把 bundle 展平为可渲染的 table/record/file；未知 kind 忽略。 */
export function replyDataBlocks(data: Reply['data'] | undefined): ReplyDataBlock[] {
  if (!isReplyData(data)) return []
  if (data.kind === 'bundle') {
    const items = Array.isArray(data.items) ? data.items : []
    return items.filter(
      (item): item is ReplyDataBlock =>
        !!item && typeof item === 'object' && BLOCK_KINDS.has(String((item as { kind?: string }).kind)),
    )
  }
  if (BLOCK_KINDS.has(data.kind)) return [data]
  return []
}

/** 交付摘要优先取第一块 table/record/file。 */
export function primaryReplyBlock(data: Reply['data'] | undefined): ReplyDataBlock | null {
  return replyDataBlocks(data)[0] ?? null
}

export interface MessageResult {
  run_id: string
  thread_id: string
  run_status: string
  reply: Reply
  /** 多条助手消息（模型说明 + 导出文件等）；缺省时仅用 reply */
  replies?: Reply[]
}

/** 一次运行进度快照（SSE progress 或 GET .../progress）。 */
export interface RunProgress {
  run_id: string
  seq: number
  phase: string
  current_label: string
  progress: number
  steps: Array<{ id: string; title: string; status: string; detail?: string }>
  activities: Array<{
    id: string
    kind: string
    name: string
    status: string
    summary?: string
    duration_ms?: number
  }>
  /** 运行内动态 Todo（控制面） */
  todos?: Array<{
    id: string
    title: string
    status: string
    evidence?: string
  }>
  updated_at: string
}

export interface ChatThreadItem {
  thread_id: string
  title: string | null
  status: 'active' | 'archived'
  created_channel: string
  last_channel: string | null
  pinned: boolean
  created_at: string
  updated_at: string
  last_message_at: string | null
}

export interface ThreadListResponse {
  items: ChatThreadItem[]
  page: number
  page_size: number
  total: number
}

export interface ThreadMessageAttachment {
  file_id: string
  filename: string
  size_bytes: number
  media_kind?: string | null
}

export interface ThreadMessageItem {
  message_id: string
  role: 'user' | 'assistant'
  content: string
  reply_type: string | null
  data: unknown
  attachments?: ThreadMessageAttachment[] | null
  error_code?: string | null
  created_at: string
  run_id: string | null
}

export interface ThreadMessagesResponse {
  items: ThreadMessageItem[]
  page: number
  page_size: number
  total: number
}

export interface SwitchThreadResult {
  thread_id: string
  skills?: SkillMenuItem[]
  chat?: boolean
  message_max_chars?: number
  poll_interval_seconds?: number
  poll_max_minutes?: number
}

export interface MappedChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  /** 模型 `<think>` 思考过程（已剥标签） */
  thinking?: string
  reply?: Reply
  runId?: string
  createdAt: number
  attachments?: { id: string; name: string; size: number; mime: string }[]
  /** 历史用户消息是否曾附带 OA 页面快照（已从 text 剥离 JSON） */
  pageAttached?: boolean
}

/** 从模型原文分离思考段与最终回答（支持流式未闭合）。 */
export interface SplitModelContent {
  thinking: string
  answer: string
  hasThinking: boolean
  /** 已见到开标签、尚未见到闭标签 */
  thinkingActive: boolean
}

// ticket 只放内存：刷新页面即失效，需要从 OA 重新进入
let ticket = ''

export function hasTicket(): boolean {
  return ticket !== ''
}

export function clearTicket() {
  ticket = ''
}

/** 读取 ?launch= 并立即从地址栏移除，避免被历史记录、Referer 或截图带出。 */
export function takeLaunchCode(loc: Location = window.location, hist: History = window.history): string {
  const url = new URL(loc.href)
  const code = url.searchParams.get('launch') ?? ''
  if (code) {
    url.searchParams.delete('launch')
    hist.replaceState(null, '', url.pathname + url.search + url.hash)
  }
  return code
}

/** 是否请求开发登录入口（保留 query，便于刷新后仍显示开发条）。 */
export function wantsDevLogin(loc: Location = window.location): boolean {
  return new URLSearchParams(loc.search).get('dev') === '1'
}

export function getDevStatus(): Promise<{ enabled: boolean }> {
  return request('GET', '/v1/chat/dev/status')
}

export async function openDevSession(oa: string, passphrase: string): Promise<ChatSessionInfo> {
  const s = await request<ChatSessionInfo>('POST', '/v1/chat/dev/session', { oa, passphrase })
  ticket = s.ticket
  return s
}

function auth(): Record<string, string> {
  return ticket ? { Authorization: `Bearer ${ticket}` } : {}
}

async function downloadBlob(path: string, filename: string, fallbackName: string): Promise<void> {
  const resp = await fetch(apiUrl(path), { headers: auth() })
  if (!resp.ok) {
    throw new ApiError(resp.status, 'DOWNLOAD_FAILED', '文件不存在或已过期')
  }
  const blob = await resp.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename || fallbackName
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/** 用当前会话下载导出文件。不能 window.open，否则带不上 Bearer（预览仍建议走 fetchExportFileBlob）。 */
export async function downloadExportFile(exportTicket: string, filename: string): Promise<void> {
  await downloadBlob(`/v1/chat/exports/${encodeURIComponent(exportTicket)}`, filename, '导出.xlsx')
}

/** 读取导出文件为 Blob（预览用；带 Bearer，不依赖匿名导出是否已部署）。 */
export async function fetchExportFileBlob(exportTicket: string): Promise<Blob> {
  const resp = await fetch(apiUrl(`/v1/chat/exports/${encodeURIComponent(exportTicket)}`), {
    headers: auth(),
  })
  if (!resp.ok) {
    throw new ApiError(resp.status, 'DOWNLOAD_FAILED', '文件不存在或已过期')
  }
  return resp.blob()
}

/** 下载本人已发送的上传附件。 */
export async function downloadOwnedFile(fileId: string, filename: string): Promise<void> {
  await downloadBlob(`/v1/chat/files/${encodeURIComponent(fileId)}`, filename, '附件')
}

/** 读取本人上传文件为 Blob（用于对话内图片预览）。 */
export async function fetchOwnedFileBlob(fileId: string): Promise<Blob> {
  const resp = await fetch(apiUrl(`/v1/chat/files/${encodeURIComponent(fileId)}`), { headers: auth() })
  if (!resp.ok) {
    throw new ApiError(resp.status, 'DOWNLOAD_FAILED', '文件不存在或已过期')
  }
  return resp.blob()
}

export function isImageAttachment(a: { name?: string; mime?: string }): boolean {
  const mime = (a.mime || '').toLowerCase()
  if (mime.startsWith('image/') || mime === 'image') return true
  const name = (a.name || '').toLowerCase()
  return /\.(png|jpe?g|webp|gif)$/i.test(name)
}

/** 文档中心下载（上传或导出，非一次性）。 */
export async function downloadDocumentFile(fileId: string, filename: string): Promise<void> {
  await downloadBlob(`/v1/chat/documents/${encodeURIComponent(fileId)}/download`, filename, '文件')
}

/** 文档中心文件 Blob（用于预览，与 downloadDocumentFile 同路径）。 */
export async function fetchDocumentFileBlob(fileId: string): Promise<Blob> {
  const resp = await fetch(apiUrl(`/v1/chat/documents/${encodeURIComponent(fileId)}/download`), {
    headers: auth(),
  })
  if (!resp.ok) {
    throw new ApiError(resp.status, 'DOWNLOAD_FAILED', '文件不存在或已过期')
  }
  return resp.blob()
}

export interface ChatDocumentItem {
  file_id: string
  filename: string
  size_bytes: number
  origin: 'upload' | 'export' | string
  media_kind?: string | null
  thread_id?: string | null
  created_at?: string | null
  ticket?: string | null
  index_status?: string | null
  row_count?: number | null
  index_error?: string | null
}

export interface ChatDocumentsResponse {
  items: ChatDocumentItem[]
  page: number
  page_size: number
  total: number
}

export function listDocuments(
  page = 1,
  pageSize = 20,
  origin?: 'upload' | 'export',
  opts?: { q?: string; createdFrom?: string },
): Promise<ChatDocumentsResponse> {
  const q = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
  if (origin) q.set('origin', origin)
  const name = opts?.q?.trim()
  if (name) q.set('q', name)
  if (opts?.createdFrom) q.set('created_from', opts.createdFrom)
  return request('GET', `/v1/chat/documents?${q}`, undefined, auth())
}

export async function openSession(launchCode: string): Promise<ChatSessionInfo> {
  const s = await request<ChatSessionInfo>('POST', '/v1/chat/session', { launch_code: launchCode })
  ticket = s.ticket
  return s
}

export function refreshSession(): Promise<{ expires_in: number }> {
  return request('POST', '/v1/chat/session/refresh', {}, auth())
}

function clientMsgId(): string {
  return newIdempotencyKey().replace(/[^\w-]/g, '')
}

export function sendMessage(message: string): Promise<MessageResult> {
  return request('POST', '/v1/chat/messages', { message, client_msg_id: clientMsgId() }, auth())
}

export function listThreads(
  page = 1,
  pageSize = 50,
  status: 'active' | 'archived' = 'active',
): Promise<ThreadListResponse> {
  const q = new URLSearchParams({ page: String(page), page_size: String(pageSize), status })
  return request('GET', `/v1/chat/threads?${q}`, undefined, auth())
}

export function createThread(): Promise<ChatThreadItem> {
  return request('POST', '/v1/chat/threads', {}, auth())
}

async function fetchThreadMessagePage(
  threadId: string,
  page: number,
  pageSize: number,
): Promise<ThreadMessagesResponse> {
  const q = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
  return request<ThreadMessagesResponse>(
    'GET',
    `/v1/chat/threads/${encodeURIComponent(threadId)}/messages?${q}`,
    undefined,
    auth(),
  )
}

export async function getThreadMessages(threadId: string): Promise<ThreadMessageItem[]> {
  const pageSize = 100
  const first = await fetchThreadMessagePage(threadId, 1, pageSize)
  if (first.items.length >= first.total || first.items.length < pageSize) return first.items
  const lastPage = Math.ceil(first.total / pageSize)
  const rest = await Promise.all(
    Array.from({ length: lastPage - 1 }, (_, i) => fetchThreadMessagePage(threadId, i + 2, pageSize)),
  )
  return [first, ...rest].flatMap((page) => page.items)
}

export function patchThread(
  threadId: string,
  body: { title?: string; status?: 'active' | 'archived' },
): Promise<ChatThreadItem> {
  return request('PATCH', `/v1/chat/threads/${encodeURIComponent(threadId)}`, body, auth())
}

export function deleteThread(threadId: string): Promise<{ ok: boolean }> {
  return request('DELETE', `/v1/chat/threads/${encodeURIComponent(threadId)}`, undefined, auth())
}

export function switchThread(threadId: string): Promise<SwitchThreadResult> {
  return request('POST', '/v1/chat/session/switch', { thread_id: threadId }, auth())
}

export type MemoryKind = 'preference' | 'constraint' | 'note'

export interface MemoryItem {
  memory_id: string
  kind: MemoryKind
  text: string
  created_at: string
  updated_at: string
}

export interface MemoryListResponse {
  items: MemoryItem[]
  total: number
  page: number
  page_size: number
}

export function listMemory(page = 1, pageSize = 100): Promise<MemoryListResponse> {
  const q = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
  return request('GET', `/v1/chat/memory?${q}`, undefined, auth())
}

export function deleteMemory(memoryId: string): Promise<{ ok: boolean }> {
  return request('DELETE', `/v1/chat/memory/${encodeURIComponent(memoryId)}`, undefined, auth())
}

/** 一键清空本人 active 记忆；须传 confirm=true（与后端契约一致）。 */
export function clearMemory(confirm = true): Promise<{ ok: boolean; deleted: number }> {
  return request('DELETE', '/v1/chat/memory', { confirm }, auth())
}

/** 员工确认卡：确认或取消（个人 Skill 落盘 / 写 Workflow）。 */
export function decideConfirmation(
  taskId: string,
  token: string,
  decision: 'confirm' | 'reject' = 'confirm',
): Promise<MessageResult> {
  return request(
    'POST',
    `/v1/chat/confirmations/${encodeURIComponent(taskId)}`,
    { token, decision },
    auth(),
  )
}

/** 记忆 kind 展示文案 */
export function memoryKindLabel(kind: MemoryKind | string): string {
  const map: Record<string, string> = { preference: '偏好', constraint: '约束', note: '备注' }
  return map[kind] ?? kind
}

/** 侧栏展示：无 title 时显示「新会话」。 */
export function threadDisplayTitle(title: string | null | undefined): string {
  const t = (title ?? '').trim()
  return t || '新会话'
}

/** 相对时间（侧栏可选）；无法解析时返回空字符串。 */
export function formatRelativeTime(iso: string | null | undefined, nowMs: number = Date.now()): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const diff = Math.max(0, nowMs - t)
  const min = Math.floor(diff / 60_000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr} 小时前`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day} 天前`
  return new Date(t).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

/** 兼容历史库把 confirmation_pending 截成 16 字的行。 */
export function normalizeReplyType(
  replyType: string | null | undefined,
  data: unknown,
): Reply['type'] {
  const raw = (replyType || '').trim()
  if (raw === 'confirmation_pending') return 'confirmation_pending'
  if (raw.startsWith('confirmation_')) return 'confirmation_pending'
  if (data && typeof data === 'object') {
    const d = data as ConfirmationPendingData
    if (d.task_id && (d.confirm_kind === 'agent_plan' || d.confirm_kind === 'skill_pack' || d.confirm_kind === 'write' || d.token)) {
      return 'confirmation_pending'
    }
  }
  return (raw || 'text') as Reply['type']
}

function threadMessageToReply(m: ThreadMessageItem): Reply {
  return {
    type: normalizeReplyType(m.reply_type, m.data),
    content: m.content,
    data: (m.data as ReplyData) ?? null,
    error_code: m.error_code ?? undefined,
  }
}

function messageAttachments(m: ThreadMessageItem): MappedChatMessage['attachments'] {
  const raw =
    m.attachments ??
    (m.data && typeof m.data === 'object' && m.data !== null && Array.isArray((m.data as { attachments?: unknown }).attachments)
      ? ((m.data as { attachments: ThreadMessageAttachment[] }).attachments)
      : null)
  if (!raw?.length) return undefined
  return raw
    .filter((a) => a?.file_id)
    .map((a) => ({
      id: a.file_id,
      name: a.filename || '附件',
      size: Number(a.size_bytes) || 0,
      mime: a.media_kind || '',
    }))
}

/** 将线程历史消息映射为对话区 Message 形状；含附件时拆成独立附件消息。 */
export function mapThreadMessages(items: ThreadMessageItem[]): MappedChatMessage[] {
  const out: MappedChatMessage[] = []
  for (const m of items) {
    const createdAt = Date.parse(m.created_at) || Date.now()
    if (m.role === 'user') {
      const atts = messageAttachments(m)
      // 附带页面时后端存的是 wire（原文+快照 JSON），展示前必须剥离
      const split = splitWireMessage(m.content || '')
      const text = split.text.trim()
      if (atts?.length) {
        out.push({
          id: `${m.message_id}_att`,
          role: 'user',
          text: '',
          createdAt,
          attachments: atts,
          runId: m.run_id ?? undefined,
        })
      }
      if (text || split.pageAttached || !atts?.length) {
        out.push({
          id: m.message_id,
          role: 'user',
          text,
          runId: m.run_id ?? undefined,
          createdAt: atts?.length ? createdAt + 1 : createdAt,
          pageAttached: split.pageAttached || undefined,
        })
      }
      continue
    }
    const reply = threadMessageToReply(m)
    const parts = splitModelContent(reply?.content ?? m.content)
    out.push({
      id: m.message_id,
      role: m.role,
      text: parts.answer,
      thinking: parts.hasThinking ? parts.thinking : undefined,
      reply,
      runId: m.run_id ?? undefined,
      createdAt,
    })
  }
  return out
}

export interface SseEvent {
  event: string
  data: any
}

/** 解析 SSE 文本：返回完整的事件与尚未结束的剩余部分；注释行（心跳）忽略。 */
export function parseSse(buffer: string): { events: SseEvent[]; rest: string } {
  const blocks = buffer.replace(/\r\n/g, '\n').split('\n\n')
  const rest = blocks.pop() ?? ''
  const events: SseEvent[] = []
  for (const block of blocks) {
    let event = 'message'
    const data: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
    }
    if (!data.length) continue
    try {
      events.push({ event, data: JSON.parse(data.join('\n')) })
    } catch {
      // 不完整或非 JSON 的数据块忽略
    }
  }
  return { events, rest }
}

export class StreamAbortedError extends Error {
  constructor() {
    super('已停止生成')
    this.name = 'StreamAbortedError'
  }
}

export interface UploadedAttachment {
  file_id: string
  filename: string
  size_bytes: number
  media_kind: string
}

/** 附件上传默认超时（避免一直停在「上传中」）。 */
export const UPLOAD_TIMEOUT_MS = 120_000

/** 整批上传。FormData 字段名为 files；不设置 Content-Type，由浏览器写 multipart 边界。signal 中止时以 AbortError 拒绝；超时抛普通 Error。prepareSession 与本次上传共用会话闸门，一直持有到响应返回。 */
export async function uploadAttachments(
  files: File[],
  signal?: AbortSignal,
  prepareSession?: () => Promise<void>,
): Promise<UploadedAttachment[]> {
  if (signal?.aborted) throw new DOMException('已取消上传', 'AbortError')
  const form = new FormData()
  for (const file of files) form.append('files', file, file.name)

  const local = new AbortController()
  let timedOut = false
  const onAbort = () => local.abort()
  signal?.addEventListener('abort', onAbort)
  const timer = window.setTimeout(() => {
    timedOut = true
    local.abort()
  }, UPLOAD_TIMEOUT_MS)

  try {
    // 服务端按当时 session 线程落库。闸门包住钉线程和整次上传，响应返回前不让别的 switch 插进来。
    return await withSessionGate(async () => {
      if (prepareSession) await prepareSession()
      if (signal?.aborted) throw new DOMException('已取消上传', 'AbortError')
      const resp = await fetch(apiUrl('/v1/chat/attachments'), {
        method: 'POST',
        headers: { Accept: 'application/json', ...auth() },
        credentials: import.meta.env.VITE_API_BASE_URL ? 'omit' : 'same-origin',
        body: form,
        signal: local.signal,
      })
      const text = await resp.text()
      let data: any = null
      try {
        data = text ? JSON.parse(text) : null
      } catch {
        data = null
      }
      if (!resp.ok) {
        const err = data?.error
        throw new ApiError(resp.status, err?.code ?? 'HTTP_ERROR', err?.message ?? `请求失败（HTTP ${resp.status}）`)
      }
      const rows = Array.isArray(data?.files) ? data.files : []
      return rows.map((row: any) => ({
        file_id: String(row?.file_id ?? ''),
        filename: String(row?.filename ?? ''),
        size_bytes: Number(row?.size_bytes ?? 0),
        media_kind: String(row?.media_kind ?? ''),
      }))
    })
  } catch (e) {
    if (signal?.aborted) throw new DOMException('已取消上传', 'AbortError')
    if (timedOut) throw new Error('上传超时，请检查网络后重试')
    throw e
  } finally {
    window.clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** 子 Agent 思考增量（SSE `subagent_delta`）。text 可能含 `<think>` 标签。 */
export type SubagentDelta = {
  subagent_id: string
  type: string
  label: string
  text: string
}

export type StreamHandlers = {
  onDelta: (piece: string) => void
  onProgress?: (p: RunProgress) => void
  onSubagentDelta?: (d: SubagentDelta) => void
}

/** 流式发送：onDelta 收到回复正文的新增片段；可选 onProgress 收进度。返回与 sendMessage 相同的完整结果。可通过 signal 中止读取。prepareSession 与本次 fetch 共用会话闸门，在响应头返回前执行。 */
export async function sendMessageStream(
  message: string,
  onDeltaOrHandlers: ((piece: string) => void) | StreamHandlers,
  signal?: AbortSignal,
  attachmentIds?: string[],
  prepareSession?: () => Promise<void>,
): Promise<MessageResult> {
  const onDelta = typeof onDeltaOrHandlers === 'function' ? onDeltaOrHandlers : onDeltaOrHandlers.onDelta
  const onProgress = typeof onDeltaOrHandlers === 'function' ? undefined : onDeltaOrHandlers.onProgress
  const onSubagentDelta = typeof onDeltaOrHandlers === 'function' ? undefined : onDeltaOrHandlers.onSubagentDelta
  try {
    // 闸门只包住钉线程和发出 POST。响应头一到就放行，SSE 正文在闸门外读，避免并行发送被整段流串行化。
    const resp = await withSessionGate(async () => {
      if (prepareSession) await prepareSession()
      return fetch(apiUrl('/v1/chat/messages/stream'), {
        method: 'POST',
        headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json', ...auth() },
        credentials: import.meta.env.VITE_API_BASE_URL ? 'omit' : 'same-origin',
        body: JSON.stringify({
          message,
          client_msg_id: clientMsgId(),
          attachment_ids: attachmentIds ?? [],
        }),
        signal,
      })
    })
    if (!resp.ok) {
      let err: any = null
      try {
        err = (await resp.json())?.error
      } catch {
        err = null
      }
      throw new ApiError(resp.status, err?.code ?? 'HTTP_ERROR', err?.message ?? `请求失败（HTTP ${resp.status}）`)
    }
    const box: { result: MessageResult | null } = { result: null }
    const handle = (events: SseEvent[]) => {
      for (const e of events) {
        if (e.event === 'progress') onProgress?.(e.data as RunProgress)
        else if (e.event === 'delta' && typeof e.data?.text === 'string') onDelta(e.data.text)
        else if (e.event === 'subagent_delta' && e.data && typeof e.data.text === 'string')
          onSubagentDelta?.(e.data as SubagentDelta)
        else if (e.event === 'done') box.result = e.data as MessageResult
        else if (e.event === 'error') throw new ApiError(500, e.data?.code ?? 'STREAM_ERROR', e.data?.message ?? '处理失败')
      }
    }
    let buffer = ''
    if (resp.body?.getReader) {
      const reader = resp.body.getReader()
      const decoder = new TextDecoder()
      for (;;) {
        if (signal?.aborted) throw new StreamAbortedError()
        const { value, done } = await reader.read()
        if (done) break
        const parsed = parseSse(buffer + decoder.decode(value, { stream: true }))
        buffer = parsed.rest
        handle(parsed.events)
      }
      buffer += decoder.decode()
    } else {
      buffer = await resp.text()
    }
    handle(parseSse(buffer + '\n\n').events)
    if (!box.result) throw new Error('连接中断，未收到完整结果，请稍后重新提问')
    return box.result
  } catch (e) {
    if (e instanceof StreamAbortedError) throw e
    if (signal?.aborted || (e as Error)?.name === 'AbortError') throw new StreamAbortedError()
    throw e
  }
}

export interface RunResult {
  run_id: string
  run_status: string
  done: boolean
  reply: Reply | null
  /** 与 MessageResult.replies 同义，轮询完成时可能带回 */
  replies?: Reply[]
}

/** 转人工后轮询本人运行的结果。 */
export function getRun(runId: string): Promise<RunResult> {
  return request('GET', `/v1/chat/runs/${encodeURIComponent(runId)}`, undefined, auth())
}

/** 拉取运行进度；204 或无进度 404 返回 null。 */
export async function getRunProgress(runId: string, afterSeq?: number): Promise<RunProgress | null> {
  const q = afterSeq != null ? `?after_seq=${afterSeq}` : ''
  const resp = await fetch(apiUrl(`/v1/chat/runs/${encodeURIComponent(runId)}/progress${q}`), {
    headers: { Accept: 'application/json', ...auth() },
    credentials: import.meta.env.VITE_API_BASE_URL ? 'omit' : 'same-origin',
  })
  if (resp.status === 204) return null
  const text = await resp.text()
  let data: any = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!resp.ok) {
    const code = data?.error?.code ?? 'HTTP_ERROR'
    if (resp.status === 404 && code === 'PROGRESS_NOT_FOUND') return null
    const err = data?.error
    throw new ApiError(resp.status, code, err?.message ?? `请求失败（HTTP ${resp.status}）`)
  }
  return data as RunProgress
}

/** 会话未返回配置时的默认值：每 5 秒轮询；介入任务默认 30 分钟过期，多留 5 分钟余量后停止。 */
export const POLL_INTERVAL_MS = 5000
export const POLL_MAX_MS = 35 * 60 * 1000

export function pollSettings(s: Pick<ChatSessionInfo, 'poll_interval_seconds' | 'poll_max_minutes'>) {
  return {
    intervalMs: s.poll_interval_seconds ? s.poll_interval_seconds * 1000 : POLL_INTERVAL_MS,
    maxMs: s.poll_max_minutes ? s.poll_max_minutes * 60 * 1000 : POLL_MAX_MS,
  }
}

/** 在过期前 2 分钟续期，最短 30 秒。 */
export function refreshDelayMs(expiresIn: number): number {
  return Math.max(30, expiresIn - 120) * 1000
}

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000

/** Skill 或其依赖 Tool 是否在近三天内新加。 */
export function isRecentSkillOrTool(s: SkillMenuItem, nowMs: number = Date.now()): boolean {
  for (const raw of [s.created_at, s.newest_tool_created_at]) {
    if (!raw) continue
    const t = Date.parse(raw)
    if (!Number.isNaN(t) && nowMs - t <= THREE_DAYS_MS && nowMs - t >= -60_000) return true
  }
  return false
}

/** 欢迎页示例：仅近三天新加的 Skill/Tool；每个 Skill 先取一条再轮流补齐，最多 max 条。 */
export function welcomeExamples(skills: SkillMenuItem[], max = 6, nowMs: number = Date.now()): string[] {
  const recent = skills.filter((s) => isRecentSkillOrTool(s, nowMs))
  const out: string[] = []
  const depth = Math.max(0, ...recent.map((s) => s.examples.length))
  for (let i = 0; i < depth && out.length < max; i++) {
    for (const s of recent) {
      const ex = s.examples[i]
      if (ex && !out.includes(ex) && out.length < max) out.push(ex)
    }
  }
  return out
}

/** 单元格展示：空值显示「—」，对象转 JSON。 */
export function cellText(v: unknown): string {
  if (v === undefined || v === null || v === '') return '—'
  return typeof v === 'object' ? JSON.stringify(v) : String(v)
}

/** 复制/思考区用：去掉 HTML 与 Markdown 粗体，流式未闭合标签一并剥掉。 */
export function plainText(content: string): string {
  return content
    .replace(/<[^>]*>/g, '')
    .replace(/<[^>]*$/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/\*\*/g, '')
}

/** 回答区用：去掉 HTML，保留 Markdown（**、表格等）供前端渲染。 */
export function answerMarkdown(content: string): string {
  return content
    .replace(/<[^>]*>/g, '')
    .replace(/<[^>]*$/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
}

const THINK_OPEN_RE = /<think\b[^>]*>/i
const THINK_CLOSE_RE = /<\/think\s*>/i

/**
 * 分离模型 `<think>…</think>` 思考过程与最终回答。
 * 流式场景下开标签未闭合时 thinkingActive=true；尾部残缺 `<…` 不进入展示。
 * 回答保留 Markdown；思考区仍用纯文本。
 */
export function splitModelContent(raw: string): SplitModelContent {
  const source = raw ?? ''
  const open = THINK_OPEN_RE.exec(source)
  if (!open || open.index === undefined) {
    return {
      thinking: '',
      answer: answerMarkdown(source),
      hasThinking: false,
      thinkingActive: false,
    }
  }

  const before = source.slice(0, open.index)
  const afterOpen = source.slice(open.index + open[0].length)
  const close = THINK_CLOSE_RE.exec(afterOpen)

  if (!close || close.index === undefined) {
    return {
      thinking: plainText(afterOpen).trim(),
      answer: answerMarkdown(before).trim(),
      hasThinking: true,
      thinkingActive: true,
    }
  }

  const thinkingRaw = afterOpen.slice(0, close.index)
  const afterClose = afterOpen.slice(close.index + close[0].length)
  // 若后续还有思考块，递归合并（少见，但避免泄漏标签到回答区）
  const rest = splitModelContent(afterClose)
  const thinkingParts = [plainText(thinkingRaw).trim()]
  if (rest.hasThinking && rest.thinking) thinkingParts.push(rest.thinking)

  const answer = [answerMarkdown(before), rest.answer]
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n\n')

  return {
    thinking: thinkingParts.filter(Boolean).join('\n\n'),
    answer,
    hasThinking: true,
    thinkingActive: rest.thinkingActive,
  }
}

/**
 * 子 Agent 思考累计原文的展示正文。
 * 与主对话同一套拆分：有 `<think>` 取思考段，无标签则保留正文，标签本身不展示。
 */
export function subagentThinkingText(raw: string): string {
  const parts = splitModelContent(raw)
  const chunks = [parts.thinking, parts.answer].map((s) => s.trim()).filter(Boolean)
  return chunks.join('\n\n')
}

/** 将模型原文落到消息展示字段（回答 + 可选思考）。 */
export function assistantDisplayFields(raw: string): {
  text: string
  thinking?: string
  thinkingActive?: boolean
} {
  const parts = splitModelContent(raw)
  return {
    text: parts.answer,
    thinking: parts.hasThinking ? parts.thinking : undefined,
    thinkingActive: parts.hasThinking ? parts.thinkingActive : undefined,
  }
}

/** Agent Skill 包（SKILL.md，与目录 Skill 并行）。 */
export interface SkillPackItem {
  id: number
  name: string
  display_name: string
  description: string
  kind: string
  source: string
  source_url?: string
  owner_oa?: string | null
  enabled: boolean
  origin: string
  invoke_count: number
  version_no: number
  in_library?: boolean
  listed?: boolean
  installed?: boolean
  publisher_oa?: string
  market_description?: string
  market_invoke_count?: number
  /** pending_admin | published | rejected | withdrawn */
  market_status?: string
  model_review_status?: string
  model_review_summary?: string
  model_review_recommend?: string
  admin_note?: string
}

export function listSkillPacks() {
  return request<{ items: SkillPackItem[] }>('GET', '/v1/chat/skill-packs', undefined, auth())
}

export function createSkillPack(skill_md: string) {
  return request<SkillPackItem>('POST', '/v1/chat/skill-packs', { skill_md }, auth())
}

export function updateSkillPack(packId: number, skill_md: string) {
  return request<SkillPackItem>('PUT', `/v1/chat/skill-packs/${packId}`, { skill_md }, auth())
}

export function setSkillPackEnabled(packId: number, enabled: boolean) {
  return request<{ id: number; enabled: boolean }>(
    'PATCH',
    `/v1/chat/skill-packs/${packId}/enabled`,
    { enabled },
    auth(),
  )
}

export function deleteSkillPack(packId: number) {
  return request<{ ok: boolean }>('DELETE', `/v1/chat/skill-packs/${packId}`, undefined, auth())
}

export function getSkillPackContent(packId: number) {
  return request<{ id: number; skill_md: string }>(
    'GET',
    `/v1/chat/skill-packs/${packId}/content`,
    undefined,
    auth(),
  )
}

export function publishSkillPack(packId: number, description = '') {
  return request<{
    pack_id: number
    status: string
    description: string
    model_review_status?: string
    model_review_summary?: string
    model_review_recommend?: string
  }>('POST', `/v1/chat/skill-packs/${packId}/publish`, { description }, auth())
}

export function withdrawSkillPack(packId: number) {
  return request<{ ok: boolean }>('POST', `/v1/chat/skill-packs/${packId}/withdraw`, {}, auth())
}

export function listSkillMarket(q = '') {
  const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''
  return request<{ items: SkillPackItem[] }>('GET', `/v1/chat/skill-market${qs}`, undefined, auth())
}

export function installSkillMarket(packId: number) {
  return request<{ pack_id: number; enabled: boolean; origin: string }>(
    'POST',
    `/v1/chat/skill-market/${packId}/install`,
    {},
    auth(),
  )
}
