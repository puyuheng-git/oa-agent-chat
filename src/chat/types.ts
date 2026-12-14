import type { InjectionKey } from 'vue'
import type { Reply } from './api'

/** Agent 运行状态（与后端约定对齐，前端统一展示） */
export type AgentStatus =
  | 'idle'
  | 'queued'
  | 'running'
  | 'waiting_input'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled'

export type StepStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped'

export type ToolCallStatus = 'pending' | 'running' | 'succeeded' | 'failed'

export type ArtifactKind = 'pdf' | 'docx' | 'xlsx' | 'csv' | 'markdown' | 'image' | 'generic'

export type ArtifactStatus = 'generating' | 'ready' | 'failed'

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'error'

/** 对话内任务交付摘要（真实结果或明确标记的演示） */
export interface DeliveryHighlight {
  label: string
  value: string
}

export interface DeliverySummary {
  title: string
  highlights: DeliveryHighlight[]
  /** true = 演示数据，非真实业务结果 */
  mock: boolean
  artifacts?: ArtifactFile[]
  /** 是否可展开查看结构化表格/详情 */
  hasStructuredData: boolean
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  /** 模型 `<think>` 思考过程正文（不含标签） */
  thinking?: string
  /** 流式中思考段尚未闭合 */
  thinkingActive?: boolean
  /** 子 Agent 独立思考块；流式按 id 归并，正文开始或本轮结束时 active 置否 */
  subagentThinking?: Array<{
    id: string
    type: string
    label: string
    content: string
    active: boolean
  }>
  reply?: Reply
  runId?: string
  streaming?: boolean
  /** 流式中的员工可见进度文案（来自 SSE progress.current_label） */
  progressLabel?: string
  createdAt: number
  attachments?: PendingAttachment[]
  /** 本条用户消息是否附带了 OA 页面快照（气泡展示标记，不渲染 JSON） */
  pageAttached?: boolean
  /** 附带页面时的菜单路径文案（如「合同管理 / 合同列表」）；历史消息可缺省 */
  pageAttachLabel?: string
  delivery?: DeliverySummary
}

export type ConfirmDecision = 'confirm' | 'reject'

/** 确认请求由 App 发起，避免确认卡随会话切换卸载后结果写丢。 */
export type ConfirmSubmit = (msg: ChatMessage, kind: ConfirmDecision) => Promise<Reply>

export const confirmSubmitKey: InjectionKey<ConfirmSubmit> = Symbol('oa-chat-confirm-submit')

export interface PendingAttachment {
  id: string
  name: string
  size: number
  mime: string
  /** 仅本地预览，未上传服务端 */
  file?: File
  previewUrl?: string
}

export interface LocalConversation {
  /** 后端 thread_id */
  id: string
  /** 后端 title；空表示新会话 */
  title: string | null
  updatedAt: number
  messages: ChatMessage[]
  /** 历史已成功拉过一次；再次进入先用这份，后台再刷新。 */
  historyLoaded?: boolean
  lastChannel?: string | null
}

export interface TaskStep {
  id: string
  title: string
  status: StepStatus
  detail?: string
  startedAt?: number
  finishedAt?: number
}

export type ToolCallKind = 'tool' | 'skill' | 'mcp' | 'oa_invoke' | 'subagent'

export interface ToolCallEvent {
  id: string
  name: string
  status: ToolCallStatus
  kind?: ToolCallKind
  durationMs?: number
  summary?: string
}

export interface ArtifactFile {
  id: string
  name: string
  kind: ArtifactKind
  sizeLabel: string
  status: ArtifactStatus
  /** Mock / 真实下载地址；空表示不可下载 */
  downloadUrl?: string
  /** 真实导出票据。下载必须带会话 Bearer，不能直接打开 downloadUrl。 */
  exportTicket?: string
  previewable: boolean
  previewNote?: string
}

export interface ApprovalItem {
  id: string
  title: string
  description: string
  risk: string
  status: ApprovalStatus
}

/** 运行内动态 Todo（与 Agent progress.todos 对齐） */
export type AgentTodoStatus = 'pending' | 'in_progress' | 'done' | 'cancelled'

export interface AgentTodoItem {
  id: string
  title: string
  status: AgentTodoStatus
  evidence?: string
}

export interface AgentTask {
  id: string
  name: string
  status: AgentStatus
  progress: number
  /** 后端 progress 快照中的当前阶段文案 */
  currentLabel?: string
  createdAt: number
  /** 已执行毫秒数（展示用） */
  elapsedMs: number
  steps: TaskStep[]
  tools: ToolCallEvent[]
  artifacts: ArtifactFile[]
  approvals: ApprovalItem[]
  /** 运行内 Todo；无则空数组 */
  todos: AgentTodoItem[]
  /** true = 演示数据，非真实 Agent 执行结果 */
  mock: boolean
}

export type NavKey =
  | 'conversations'
  | 'workspace'
  | 'tasks'
  | 'documents'
  | 'knowledge'

/** 对话壳展示密度：workbench=左右栏可用；chat=仅对话区（半屏） */
export type DisplayMode = 'workbench' | 'chat'
