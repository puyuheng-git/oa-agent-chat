<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { Close, Fold, Expand, Monitor, Document, Download } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import {
  downloadDocumentFile,
  downloadExportFile,
  downloadOwnedFile,
} from '../api'
import { errorMessage } from '../../shared/http'
import TaskInspector from './TaskInspector.vue'
import FilePreviewPanel from './FilePreviewPanel.vue'
import type { AgentTask } from '../types'
import type { PreviewFile } from '../preview-file'

const props = defineProps<{
  open: boolean
  mode: 'task' | 'preview'
  task: AgentTask | null
  threadId?: string
  previewFile: PreviewFile | null
}>()

const emit = defineEmits<{
  'update:open': [v: boolean]
  'update:mode': [m: 'task' | 'preview']
  approve: [id: string]
  reject: [id: string]
  'preview-file': [f: PreviewFile]
}>()

const STORAGE_KEY = 'ds-chat-rail-width'
const MIN_W = 280
const MAX_W = 720
const DEFAULT_W = 300

function readStoredWidth(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const n = raw ? Number(raw) : DEFAULT_W
    if (!Number.isFinite(n)) return DEFAULT_W
    return Math.min(MAX_W, Math.max(MIN_W, Math.round(n)))
  } catch {
    return DEFAULT_W
  }
}

const menuOpen = ref(true)
const railWidth = ref(readStoredWidth())
const resizing = ref(false)

let dragStartX = 0
let dragStartW = 0

function clampWidth(w: number) {
  const maxByViewport =
    typeof window !== 'undefined' ? Math.min(MAX_W, Math.floor(window.innerWidth * 0.6)) : MAX_W
  return Math.min(maxByViewport, Math.max(MIN_W, Math.round(w)))
}

function onResizeMove(ev: PointerEvent) {
  if (!resizing.value) return
  // 从右栏左缘向左拖 → 加宽；向右拖 → 变窄
  const delta = dragStartX - ev.clientX
  railWidth.value = clampWidth(dragStartW + delta)
}

function stopResize() {
  if (!resizing.value) return
  resizing.value = false
  try {
    localStorage.setItem(STORAGE_KEY, String(railWidth.value))
  } catch {
    /* ignore */
  }
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', stopResize)
  window.removeEventListener('pointercancel', stopResize)
  document.body.style.removeProperty('cursor')
  document.body.style.removeProperty('user-select')
}

function startResize(ev: PointerEvent) {
  if (ev.button !== 0) return
  ev.preventDefault()
  resizing.value = true
  dragStartX = ev.clientX
  dragStartW = railWidth.value
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', stopResize)
  window.addEventListener('pointercancel', stopResize)
}

onUnmounted(() => {
  stopResize()
})

async function onPreviewDownload() {
  const f = props.previewFile
  if (!f) return
  try {
    const via = f.downloadVia
    if (via === 'export' && f.exportTicket) {
      await downloadExportFile(f.exportTicket, f.name)
    } else if (via === 'owned' && f.fileId) {
      await downloadOwnedFile(f.fileId, f.name)
    } else if (via === 'document' && f.fileId) {
      await downloadDocumentFile(f.fileId, f.name)
    } else if (f.exportTicket) {
      await downloadExportFile(f.exportTicket, f.name)
    } else {
      ElMessage.info('暂无下载地址')
    }
  } catch (e) {
    ElMessage.error(errorMessage(e))
  }
}
</script>

<template>
  <aside
    v-if="open"
    :class="['rail', 'desktop-rail', { 'rail--preview': mode === 'preview', 'rail--resizing': resizing }]"
    :style="{ width: `${railWidth}px` }"
  >
    <div
      class="resize-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label="拖动调整右侧栏宽度"
      :aria-valuenow="railWidth"
      :aria-valuemin="MIN_W"
      :aria-valuemax="MAX_W"
      tabindex="0"
      @pointerdown="startResize"
    />
    <header class="rail-chrome">
      <div :class="['fab', { collapsed: !menuOpen }]">
        <button
          type="button"
          class="fab-toggle"
          :aria-label="menuOpen ? '折叠菜单' : '展开菜单'"
          @click="menuOpen = !menuOpen"
        >
          <el-icon><Fold v-if="menuOpen" /><Expand v-else /></el-icon>
        </button>
        <div v-if="menuOpen" class="fab-menu">
          <button
            type="button"
            :class="{ active: mode === 'task' }"
            @click="emit('update:mode', 'task')"
          >
            <el-icon><Monitor /></el-icon>
            任务进度
          </button>
          <button
            type="button"
            :class="{ active: mode === 'preview' }"
            @click="emit('update:mode', 'preview')"
          >
            <el-icon><Document /></el-icon>
            文件预览
          </button>
        </div>
      </div>

      <div class="rail-chrome-main">
        <template v-if="mode === 'preview'">
          <span class="rail-chrome-tag">文件预览</span>
          <span
            v-if="previewFile"
            class="rail-chrome-file"
            :title="previewFile.name"
          >{{ previewFile.name }}</span>
          <span v-else class="rail-chrome-hint">在对话中点「预览」打开文件</span>
        </template>
        <span v-else class="rail-chrome-title">任务进度</span>
      </div>

      <button
        v-if="mode === 'preview' && previewFile"
        type="button"
        class="rail-chrome-dl"
        title="下载"
        @click="onPreviewDownload"
      >
        <el-icon><Download /></el-icon>
        <span>下载</span>
      </button>
      <button
        type="button"
        class="rail-chrome-close"
        aria-label="关闭侧栏"
        @click="emit('update:open', false)"
      >
        <el-icon><Close /></el-icon>
      </button>
    </header>

    <TaskInspector
      v-show="mode === 'task'"
      class="pane"
      :task="task"
      :open="open"
      :thread-id="threadId"
      @update:open="emit('update:open', $event)"
      @approve="emit('approve', $event)"
      @reject="emit('reject', $event)"
      @preview-file="emit('preview-file', $event)"
    />
    <FilePreviewPanel
      v-show="mode === 'preview'"
      class="pane"
      :file="previewFile"
      hide-header
    />
  </aside>
</template>

<style scoped>
.rail {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  flex-shrink: 0;
  background: transparent;
  border-left: 1px solid rgba(220, 230, 241, 0.75);
}
.rail--resizing {
  transition: none;
}
.resize-handle {
  position: absolute;
  left: -3px;
  top: 0;
  bottom: 0;
  width: 6px;
  z-index: 6;
  cursor: col-resize;
  touch-action: none;
}
.resize-handle::after {
  content: '';
  position: absolute;
  left: 2px;
  top: 0;
  bottom: 0;
  width: 2px;
  background: transparent;
  transition: background 0.15s;
}
.resize-handle:hover::after,
.rail--resizing .resize-handle::after {
  background: var(--ds-brand);
}
.pane {
  flex: 1;
  min-height: 0;
  width: 100%;
}
/* 顶栏已由 rail-chrome 统一提供，避免任务检查器再出一层标题导致跳动感 */
.pane :deep(.inspector > .head) {
  display: none;
}
.rail-chrome {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  height: 44px;
  padding: 0 8px 0 48px;
  border-bottom: 1px solid rgba(220, 230, 241, 0.75);
  background: rgba(255, 255, 255, 0.62);
  backdrop-filter: blur(14px) saturate(1.2);
  -webkit-backdrop-filter: blur(14px) saturate(1.2);
  z-index: 4;
}
.rail-chrome-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}
.rail-chrome-title {
  min-width: 0;
  font-size: 13px;
  font-weight: 650;
  color: var(--ds-title);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rail-chrome-tag {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 650;
  color: var(--ds-muted);
  letter-spacing: 0.01em;
}
.rail-chrome-file {
  min-width: 0;
  flex: 1;
  font-size: 13px;
  font-weight: 650;
  color: var(--ds-title);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rail-chrome-hint {
  min-width: 0;
  font-size: 12px;
  color: var(--ds-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rail-chrome-dl {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--ds-line);
  border-radius: 8px;
  background: #fff;
  color: var(--ds-body);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
}
.rail-chrome-dl:hover {
  border-color: rgba(0, 138, 231, 0.35);
  color: var(--ds-brand);
  background: var(--ds-brand-soft);
}
.rail-chrome-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--ds-muted);
  cursor: pointer;
  flex-shrink: 0;
}
.rail-chrome-close:hover {
  background: var(--ds-brand-soft);
  color: var(--ds-brand);
}
.fab {
  position: absolute;
  left: 8px;
  top: 6px;
  z-index: 5;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  max-width: calc(100% - 16px);
}
.fab.collapsed .fab-toggle {
  box-shadow: 0 4px 14px rgba(23, 43, 77, 0.12);
}
.fab-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 1px solid var(--ds-line);
  border-radius: 10px;
  background: #fff;
  color: var(--ds-muted);
  cursor: pointer;
  transition:
    background 0.15s,
    color 0.15s,
    border-color 0.15s;
}
.fab-toggle:hover {
  background: var(--ds-brand-soft);
  color: var(--ds-brand);
  border-color: rgba(0, 138, 231, 0.35);
}
.fab-menu {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px;
  border-radius: 12px;
  border: 1px solid var(--ds-line);
  background: #fff;
  box-shadow: 0 8px 22px rgba(23, 43, 77, 0.1);
}
.fab-menu button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  font-size: 12px;
  font-weight: 600;
  color: var(--ds-body);
  cursor: pointer;
  white-space: nowrap;
  text-align: left;
}
.fab-menu button:hover {
  background: var(--ds-brand-soft);
  color: var(--ds-brand);
}
.fab-menu button.active {
  background: var(--ds-brand-soft);
  color: var(--ds-brand);
}
@media (max-width: 1100px) {
  .desktop-rail {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 40;
    box-shadow: -4px 0 20px rgba(23, 43, 77, 0.1);
  }
}
</style>
