<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Paperclip, Promotion, VideoPause, Monitor } from '@element-plus/icons-vue'
import type { InputInstance } from 'element-plus'
import AttachmentList from './AttachmentList.vue'
import type { PendingAttachment } from '../types'
import {
  ACCEPT,
  TYPE_HINT,
  appendPending,
  canSendMessage,
  captionBesideFiles,
  filesFromClipboard,
} from './files-from-clipboard'

const props = defineProps<{
  modelValue: string
  maxChars: number
  sending: boolean
  placeholder?: string
  attachments: PendingAttachment[]
  /** 宿主是否已加载 page-agent */
  pageAgentAvailable?: boolean
  /** 是否将在下次发送附带当前页 */
  pendingPageAttach?: boolean
  /** 当前页菜单路径预览；空则回退「当前 OA 页面」 */
  pageAttachLabel?: string
  /** 正在编辑历史用户消息 */
  editing?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [v: string]
  send: []
  stop: []
  'cancel-edit': []
  'update:attachments': [items: PendingAttachment[]]
  'toggle-page-attach': []
}>()

const fileInput = ref<HTMLInputElement | null>(null)
const textInput = ref<InputInstance | null>(null)
const focused = ref(false)
const canSend = computed(() => canSendMessage(props.modelValue, props.attachments.length, props.sending))
const charCount = computed(() => props.modelValue.length)
const showCharCount = computed(() => focused.value || charCount.value > 0 || props.maxChars < 100000)

watch(
  () => props.sending,
  async (sending, wasSending) => {
    if (wasSending && !sending) {
      await nextTick()
      textInput.value?.focus()
    }
  },
)
const attachHint = computed(() => {
  if (!props.attachments.length) return ''
  if (props.sending) return `正在上传并发送 ${props.attachments.length} 个附件…`
  return `已选择 ${props.attachments.length} 个附件（本地待发送）`
})

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    if (canSend.value) emit('send')
  }
}

function pickFiles() {
  fileInput.value?.click()
}

function addFiles(files: File[]) {
  if (!files.length) return
  const { next, rejected } = appendPending(props.attachments, files)
  if (rejected) ElMessage.warning(TYPE_HINT)
  if (next === props.attachments) return
  emit('update:attachments', next)
}

function onFiles(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  addFiles(files)
}

function nativeTextarea(): HTMLTextAreaElement | null {
  const raw = textInput.value?.textarea as HTMLTextAreaElement | { value?: HTMLTextAreaElement | null } | undefined
  if (!raw) return null
  if (typeof HTMLTextAreaElement !== 'undefined' && raw instanceof HTMLTextAreaElement) return raw
  return (raw as { value?: HTMLTextAreaElement | null }).value ?? null
}

function insertAtCursor(text: string) {
  const current = props.modelValue
  const el = nativeTextarea()
  const start = el?.selectionStart ?? current.length
  const end = el?.selectionEnd ?? start
  const next = (current.slice(0, start) + text + current.slice(end)).slice(0, props.maxChars)
  emit('update:modelValue', next)
  const caret = Math.min(start + text.length, next.length)
  void nextTick(() => {
    const node = nativeTextarea()
    node?.focus()
    node?.setSelectionRange(caret, caret)
  })
}

function onPaste(e: ClipboardEvent) {
  const { files, text } = filesFromClipboard(e.clipboardData)
  if (!files.length) return
  e.preventDefault()
  addFiles(files)
  const caption = captionBesideFiles(text, files)
  if (caption) insertAtCursor(caption)
}

function removeAtt(id: string) {
  const target = props.attachments.find((a) => a.id === id)
  if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl)
  emit(
    'update:attachments',
    props.attachments.filter((a) => a.id !== id),
  )
}
</script>

<template>
  <div class="composer" @paste="onPaste">
    <div class="composer-inner">
      <AttachmentList :items="attachments" :uploading="sending" @remove="removeAtt" />
      <p v-if="attachHint" class="attach-status">{{ attachHint }}</p>
      <p v-if="editing" class="edit-status">
        <span>正在编辑历史消息，发送后将从该条起重新生成回答</span>
        <button type="button" class="cancel-page" @click="emit('cancel-edit')">取消编辑</button>
      </p>
      <p v-if="pendingPageAttach" class="page-attach-status">
        <span>下次发送将附带页面：{{ pageAttachLabel || '当前 OA 页面' }}</span>
        <button type="button" class="cancel-page" @click="emit('toggle-page-attach')">取消附带</button>
      </p>
      <div :class="['box', { focused, sending, editing }]">
        <el-input
          ref="textInput"
          :model-value="modelValue"
          type="textarea"
          :autosize="{ minRows: 1, maxRows: 5 }"
          :maxlength="maxChars"
          :placeholder="placeholder || '描述你的工作任务…（Enter 发送，Shift+Enter 换行）'"
          resize="none"
          @update:model-value="emit('update:modelValue', $event)"
          @keydown="onKeydown"
          @focus="focused = true"
          @blur="focused = false"
        />
        <div class="toolbar">
          <div class="left">
            <button type="button" class="tool-btn" aria-label="添加附件" @click="pickFiles">
              <el-icon :size="16"><Paperclip /></el-icon>
              <span>附件</span>
            </button>
            <button
              v-if="pageAgentAvailable"
              type="button"
              :class="['tool-btn', { active: pendingPageAttach }]"
              :aria-pressed="pendingPageAttach"
              aria-label="附带当前 OA 页面"
              @click="emit('toggle-page-attach')"
            >
              <el-icon :size="16"><Monitor /></el-icon>
              <span>当前页</span>
            </button>
            <input ref="fileInput" type="file" multiple class="hidden" :accept="ACCEPT" @change="onFiles" />
            <span v-if="showCharCount" class="char-count" :class="{ warn: charCount > maxChars * 0.9 }">
              {{ charCount.toLocaleString() }} / {{ maxChars.toLocaleString() }}
            </span>
          </div>
          <div class="right">
            <button
              v-if="sending"
              type="button"
              class="stop-btn"
              aria-label="停止本次对话"
              @click="emit('stop')"
            >
              <el-icon><VideoPause /></el-icon>
              停止
            </button>
            <button
              type="button"
              class="send-btn"
              :disabled="!canSend"
              :aria-disabled="!canSend"
              aria-label="发送消息"
              @click="emit('send')"
            >
              <el-icon><Promotion /></el-icon>
              {{ editing ? '重新发送' : '发送' }}
            </button>
          </div>
        </div>
      </div>
      <p v-if="sending" class="hint">点「停止」将取消本次对话，后台任务也会停止。</p>
      <p v-else-if="pageAgentAvailable && !pendingPageAttach" class="hint">
        可点「当前页」附带正在看的 OA 页面。内容仅基于你的员工身份与权限；敏感操作需独立审批。
      </p>
      <p v-else class="hint">内容仅基于你的员工身份与权限；敏感操作需独立审批。</p>
    </div>
  </div>
</template>

<style scoped>
.composer {
  flex-shrink: 0;
  padding: 0 20px 14px;
  border-top: 1px solid rgba(220, 230, 241, 0.7);
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.28) 0%, rgba(255, 255, 255, 0.72) 40%);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}
.composer-inner {
  max-width: var(--ds-chat-max);
  margin: 0 auto;
  padding-top: 12px;
}
.attach-status {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--ds-warning);
  background: var(--ds-warning-bg);
  border-radius: 6px;
  padding: 5px 10px;
}
.edit-status,
.page-attach-status {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--ds-brand);
  background: var(--ds-brand-soft);
  border-radius: 6px;
  padding: 5px 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.cancel-page {
  border: none;
  background: transparent;
  color: var(--ds-brand);
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  padding: 0;
  flex-shrink: 0;
}
.tool-btn.active {
  background: var(--ds-brand-soft);
  color: var(--ds-brand);
}
.box {
  background: rgba(255, 255, 255, 0.88);
  border: 1px solid rgba(214, 226, 239, 0.95);
  border-radius: var(--ds-radius-lg);
  padding: 8px 10px 6px;
  box-shadow: 0 8px 28px rgba(18, 48, 84, 0.06);
  transition: border-color 0.2s var(--ds-ease), box-shadow 0.22s var(--ds-ease),
    background 0.2s;
}
.box.focused {
  border-color: rgba(0, 138, 231, 0.5);
  background: #fff;
  box-shadow: 0 10px 32px rgba(0, 117, 199, 0.12);
}
.box.editing {
  border-color: rgba(0, 138, 231, 0.55);
}
.box :deep(.el-textarea__inner) {
  box-shadow: none !important;
  border: none !important;
  background: transparent;
  padding: 4px 2px 6px;
  color: var(--ds-title);
  font-size: 15px;
  line-height: 1.55;
}
.box :deep(.el-textarea__inner::placeholder) {
  color: #9aabbc;
  font-size: 14px;
}
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding-top: 4px;
}
.left,
.right {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.char-count {
  margin-left: 4px;
  font-size: 11px;
  color: var(--ds-muted);
  font-variant-numeric: tabular-nums;
}
.char-count.warn {
  color: var(--ds-warning);
  font-weight: 600;
}
.tool-btn {
  height: 30px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ds-body);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 13px;
  font-weight: 600;
}
.tool-btn:hover {
  background: var(--ds-brand-soft);
  color: var(--ds-brand);
}
.send-btn,
.stop-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 34px;
  padding: 0 14px;
  border: none;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.send-btn {
  background: var(--ds-brand);
  color: #fff;
}
.send-btn:hover:not(:disabled) {
  background: var(--ds-brand-hover);
}
.send-btn:disabled {
  background: #c5d0dc;
  color: #fff;
  cursor: not-allowed;
}
.stop-btn {
  background: var(--ds-danger-bg);
  color: var(--ds-danger);
  border: 1px solid #fecdca;
}
.hint {
  margin: 8px 0 0;
  text-align: center;
  font-size: 12px;
  color: var(--ds-muted);
  line-height: 1.4;
}
.hidden {
  display: none;
}

@media (max-width: 560px) {
  .tool-btn span {
    display: none;
  }
  .char-count {
    display: none;
  }
}
</style>
