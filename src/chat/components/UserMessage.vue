<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Document, Download, EditPen, View } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { downloadOwnedFile, fetchOwnedFileBlob, isImageAttachment } from '../api'
import { errorMessage } from '../../shared/http'
import { previewFromAttachment, type PreviewFile } from '../preview-file'
import type { ChatMessage, PendingAttachment } from '../types'

/** 折叠态约 8 行（15px × 1.55） */
const COLLAPSED_MAX_PX = Math.round(15 * 1.55 * 8)

const props = defineProps<{ message: ChatMessage }>()
const emit = defineEmits<{
  'preview-file': [f: PreviewFile]
  edit: []
}>()

const previewUrls = ref<Record<string, string>>({})
let previewLoadSeq = 0

const textEl = ref<HTMLElement | null>(null)
const expanded = ref(false)
const overflow = ref(false)
let textResizeObserver: ResizeObserver | null = null

async function measureTextOverflow() {
  await nextTick()
  const el = textEl.value
  if (!el || !props.message.text) {
    overflow.value = false
    return
  }
  // scrollHeight 在 overflow:hidden 时仍为完整内容高度
  overflow.value = el.scrollHeight > COLLAPSED_MAX_PX + 1
}

function toggleTextExpand() {
  expanded.value = !expanded.value
  void measureTextOverflow()
}

function sizeLabel(n: number) {
  if (!n) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

function revokeOwned(urls: Record<string, string>, keep?: Set<string>) {
  for (const [id, url] of Object.entries(urls)) {
    if (keep?.has(id)) continue
    // 仅回收本组件 createObjectURL；props 上的 previewUrl 可能仍被消息缓存复用
    const fromProp = (props.message.attachments || []).find((a) => a.id === id)?.previewUrl
    if (url.startsWith('blob:') && url !== fromProp) {
      URL.revokeObjectURL(url)
    }
  }
}

async function loadPreviews() {
  const seq = ++previewLoadSeq
  const next: Record<string, string> = {}
  const keep = new Set<string>()
  for (const a of props.message.attachments || []) {
    if (!isImageAttachment(a)) continue
    if (a.previewUrl) {
      next[a.id] = a.previewUrl
      keep.add(a.id)
      continue
    }
    if (!a.id || a.id.startsWith('att_')) continue
    try {
      const blob = await fetchOwnedFileBlob(a.id)
      if (seq !== previewLoadSeq) return
      next[a.id] = URL.createObjectURL(blob)
    } catch {
      // 预览失败仍可点下载
    }
  }
  if (seq !== previewLoadSeq) return
  revokeOwned(previewUrls.value, new Set(Object.keys(next)))
  previewUrls.value = next
}

async function onDownload(a: PendingAttachment) {
  if (!a.id) return
  try {
    await downloadOwnedFile(a.id, a.name)
  } catch (e) {
    ElMessage.error(errorMessage(e))
  }
}

function onPreviewAttachment(a: PendingAttachment) {
  if (!a.id) return
  emit('preview-file', previewFromAttachment(a))
}

watch(
  () =>
    (props.message.attachments || [])
      .map((a) => `${a.id}:${a.previewUrl || ''}:${a.mime || ''}:${a.name || ''}`)
      .join('|'),
  () => {
    void loadPreviews()
  },
)

watch(
  () => props.message.text,
  () => {
    expanded.value = false
    void measureTextOverflow()
  },
)

watch(textEl, (el, prev) => {
  if (prev && textResizeObserver) textResizeObserver.unobserve(prev)
  if (!el) {
    overflow.value = false
    return
  }
  if (typeof ResizeObserver !== 'undefined') {
    if (!textResizeObserver) {
      textResizeObserver = new ResizeObserver(() => {
        void measureTextOverflow()
      })
    }
    textResizeObserver.observe(el)
  }
  void measureTextOverflow()
})

onMounted(() => {
  void loadPreviews()
  void measureTextOverflow()
})

onBeforeUnmount(() => {
  previewLoadSeq += 1
  revokeOwned(previewUrls.value)
  previewUrls.value = {}
  textResizeObserver?.disconnect()
  textResizeObserver = null
})
</script>

<template>
  <div class="row user">
    <div v-if="message.attachments?.length && !message.text" class="atts-only">
      <div v-for="a in message.attachments" :key="a.id" class="att-chip">
        <button
          v-if="previewUrls[a.id]"
          type="button"
          class="img-card"
          :title="`预览 ${a.name}`"
          @click="onPreviewAttachment(a)"
        >
          <img :src="previewUrls[a.id]" :alt="a.name" class="shot" />
        </button>
        <div v-else class="att-card" :title="a.name">
          <el-icon class="ico"><Document /></el-icon>
          <span class="meta">
            <span class="name">{{ a.name }}</span>
            <span v-if="a.size" class="size">{{ sizeLabel(a.size) }}</span>
          </span>
        </div>
        <div class="chip-acts">
          <button type="button" class="chip-btn" title="预览" @click="onPreviewAttachment(a)">
            <el-icon><View /></el-icon>
            <span>预览</span>
          </button>
          <button type="button" class="chip-btn primary" title="下载" @click="onDownload(a)">
            <el-icon><Download /></el-icon>
            <span>下载</span>
          </button>
        </div>
      </div>
    </div>
    <div v-else class="user-col">
      <div class="bubble">
        <div
          v-if="message.text"
          ref="textEl"
          class="text"
          :class="{ collapsed: !expanded, fade: overflow && !expanded }"
        >{{ message.text }}</div>
        <button
          v-if="message.text && overflow"
          type="button"
          class="expand-btn"
          :aria-expanded="expanded"
          @click="toggleTextExpand"
        >
          {{ expanded ? '收起' : '展开全文' }}
        </button>
        <div v-if="message.pageAttached" class="page-tag">
          <span>已附带页面</span>
          <span v-if="message.pageAttachLabel" class="page-tag-path">{{ message.pageAttachLabel }}</span>
        </div>
        <div v-if="message.attachments?.length" class="atts-wrap">
          <div v-for="a in message.attachments" :key="a.id" class="att-inline">
            <button
              v-if="previewUrls[a.id]"
              type="button"
              class="img-inline"
              :title="`预览 ${a.name}`"
              @click="onPreviewAttachment(a)"
            >
              <img :src="previewUrls[a.id]" :alt="a.name" />
            </button>
            <span v-else class="att-name" :title="a.name">{{ a.name }}</span>
            <div class="inline-acts">
              <button type="button" class="chip-btn light" title="预览" @click="onPreviewAttachment(a)">
                <el-icon><View /></el-icon>
              </button>
              <button type="button" class="chip-btn light" title="下载" @click="onDownload(a)">
                <el-icon><Download /></el-icon>
              </button>
            </div>
          </div>
        </div>
      </div>
      <div v-if="message.text.trim()" class="user-acts">
        <button type="button" class="edit-btn" title="编辑并重新发送" @click="emit('edit')">
          <el-icon :size="13"><EditPen /></el-icon>
          <span>编辑</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.row {
  display: flex;
  margin-bottom: 16px;
}
.user {
  justify-content: flex-end;
}
.user-col {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  max-width: min(88%, 760px);
  gap: 4px;
}
.bubble {
  width: 100%;
  padding: 10px 14px;
  border-radius: 12px 12px 4px 12px;
  background: var(--ds-brand);
  color: #fff;
}
.user-acts {
  display: flex;
  justify-content: flex-end;
  opacity: 0;
  transition: opacity 0.15s;
}
.user-col:hover .user-acts,
.user-col:focus-within .user-acts {
  opacity: 1;
}
@media (hover: none) {
  .user-acts {
    opacity: 1;
  }
}
.edit-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ds-muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.edit-btn:hover {
  color: var(--ds-brand);
  background: var(--ds-brand-soft);
}
.text {
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 15px;
  line-height: 1.55;
}
.text.collapsed {
  max-height: calc(1.55em * 8);
  overflow: hidden;
}
.text.fade {
  position: relative;
}
.text.fade::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2.2em;
  background: linear-gradient(to bottom, rgba(0, 138, 231, 0), var(--ds-brand));
  pointer-events: none;
}
.expand-btn {
  display: inline-flex;
  align-items: center;
  margin-top: 6px;
  padding: 0;
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.92);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
.expand-btn:hover {
  color: #fff;
}
.page-tag {
  margin-top: 8px;
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  font-size: 11px;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.2);
  color: #fff;
}
.page-tag-path {
  font-size: 10px;
  font-weight: 500;
  opacity: 0.78;
  word-break: break-all;
}
.atts-wrap {
  margin: 8px 0 0;
  padding: 8px 0 0;
  border-top: 1px solid rgba(255, 255, 255, 0.22);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.att-inline {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.att-name {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  text-decoration: underline;
  text-underline-offset: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.inline-acts {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
}
.atts-only {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  justify-content: flex-end;
  max-width: min(88%, 760px);
}
.att-chip {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-width: 260px;
  padding: 8px;
  border: 1px solid var(--ds-line);
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(23, 43, 77, 0.06);
}
.att-card {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--ds-title);
  text-align: left;
}
.img-card {
  border: none;
  padding: 0;
  background: transparent;
  cursor: pointer;
  border-radius: 8px;
  overflow: hidden;
  display: block;
}
.img-card .shot,
.img-inline img {
  display: block;
  max-width: min(240px, 70vw);
  max-height: 180px;
  object-fit: contain;
  background: #fff;
}
.img-inline {
  border: none;
  padding: 0;
  background: transparent;
  cursor: pointer;
  border-radius: 8px;
  overflow: hidden;
  display: block;
  flex-shrink: 0;
}
.img-inline img {
  max-width: min(160px, 50vw);
  max-height: 120px;
  border-radius: 8px;
}
.chip-acts {
  display: flex;
  gap: 6px;
}
.chip-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--ds-line);
  border-radius: 8px;
  background: #fff;
  color: var(--ds-body);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.chip-btn:hover {
  border-color: rgba(0, 138, 231, 0.35);
  color: var(--ds-brand);
  background: var(--ds-brand-soft);
}
.chip-btn.primary {
  background: var(--ds-brand);
  border-color: var(--ds-brand);
  color: #fff;
}
.chip-btn.primary:hover {
  background: var(--ds-brand-hover);
  border-color: var(--ds-brand-hover);
  color: #fff;
}
.chip-btn.light {
  width: 28px;
  padding: 0;
  border-color: rgba(255, 255, 255, 0.35);
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
}
.chip-btn.light:hover {
  background: rgba(255, 255, 255, 0.28);
  border-color: rgba(255, 255, 255, 0.55);
  color: #fff;
}
.ico {
  flex-shrink: 0;
  color: var(--ds-brand);
}
.meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.name {
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.size {
  font-size: 11px;
  color: var(--ds-muted);
}
</style>
