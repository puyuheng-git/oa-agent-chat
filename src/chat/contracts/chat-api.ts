/**
 * 员工对话 API 请求形状（与 Orchestrator /v1/chat 对齐）。
 * 权威 OpenAPI：`contracts/chat-v1.openapi.json`（由 oa-langGraph `scripts/export_chat_openapi.py` 生成）。
 */

/** POST /v1/chat/messages 与 /messages/stream */
export type ChatMessageRequest = {
  message: string
  client_msg_id: string
  attachment_ids?: string[]
  /** 本轮执行线程；多会话并行时应显式传入 */
  thread_id?: string
}

/** POST /v1/chat/attachments（multipart）：files + 可选 thread_id */
export type ChatAttachmentFormFields = {
  files: File[]
  thread_id?: string
}

/** SSE event names on /messages/stream */
export type ChatSseEvent = 'delta' | 'progress' | 'subagent_delta' | 'done' | 'error'
