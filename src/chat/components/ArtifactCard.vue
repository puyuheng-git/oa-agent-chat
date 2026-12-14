<script setup lang="ts">
import { computed } from 'vue'
import { Document, Download, View } from '@element-plus/icons-vue'
import type { ArtifactFile } from '../types'

const props = withDefaults(
  defineProps<{
    file: ArtifactFile
    /** chat：对话内导出回复；rail：侧栏产物列表 */
    variant?: 'chat' | 'rail'
  }>(),
  { variant: 'rail' },
)

const emit = defineEmits<{
  preview: [file: ArtifactFile]
  download: [file: ArtifactFile]
}>()

function onDblClick() {
  if (!props.file.previewable) return
  emit('preview', props.file)
}

const kindLabel: Record<string, string> = {
  pdf: 'PDF',
  docx: 'DOCX',
  xlsx: 'XLSX',
  csv: 'CSV',
  markdown: 'Markdown',
  image: '图片',
  generic: '文件',
}

const statusText = computed(() => {
  if (props.file.status === 'ready') return '已生成'
  if (props.file.status === 'generating') return '生成中'
  return '失败'
})

const ext = computed(() => {
  const n = props.file.name || ''
  const i = n.lastIndexOf('.')
  return i >= 0 ? n.slice(i + 1).toUpperCase() : (kindLabel[props.file.kind] || 'FILE')
})
</script>

<template>
  <div :class="['card', variant]" @dblclick="onDblClick">
    <div class="icon" aria-hidden="true">
      <span class="ext">{{ ext.slice(0, 4) }}</span>
      <el-icon class="doc"><Document /></el-icon>
    </div>
    <div class="meta">
      <div class="name" :title="file.name">{{ file.name }}</div>
      <div class="sub">
        <span>{{ kindLabel[file.kind] || '文件' }}</span>
        <span class="dot">·</span>
        <span>{{ file.sizeLabel }}</span>
        <span class="dot">·</span>
        <span :class="['status', file.status]">{{ statusText }}</span>
      </div>
    </div>
    <div class="acts">
      <button
        type="button"
        class="act"
        title="预览"
        :disabled="!file.previewable"
        @click.stop="emit('preview', file)"
        @dblclick.stop
      >
        <el-icon><View /></el-icon>
        <span v-if="variant === 'chat'">预览</span>
      </button>
      <button
        type="button"
        class="act primary"
        title="下载"
        :disabled="file.status !== 'ready'"
        @click.stop="emit('download', file)"
        @dblclick.stop
      >
        <el-icon><Download /></el-icon>
        <span v-if="variant === 'chat'">下载</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--ds-line);
  border-radius: 12px;
  background: #fff;
  margin-bottom: 8px;
  transition:
    border-color 0.15s var(--ds-ease),
    box-shadow 0.15s var(--ds-ease);
}
.card.chat {
  margin: 10px 0 2px;
  max-width: 420px;
  padding: 12px 14px;
  background:
    linear-gradient(135deg, rgba(0, 138, 231, 0.04), transparent 42%),
    #fff;
  box-shadow: var(--ds-shadow);
}
.card:hover {
  border-color: rgba(0, 138, 231, 0.32);
  box-shadow: 0 6px 16px rgba(0, 138, 231, 0.07);
}
.icon {
  position: relative;
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: linear-gradient(160deg, #f3f9ff, var(--ds-brand-soft));
  color: var(--ds-brand);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid rgba(0, 138, 231, 0.14);
  overflow: hidden;
}
.ext {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--ds-brand-deep);
}
.doc {
  display: none;
}
.meta {
  min-width: 0;
  flex: 1;
}
.name {
  font-size: 13.5px;
  font-weight: 650;
  color: var(--ds-title);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 1.35;
}
.sub {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
  color: var(--ds-muted);
  margin-top: 3px;
  line-height: 1.35;
}
.sub .dot {
  opacity: 0.55;
}
.status.ready {
  color: var(--ds-success);
}
.status.generating {
  color: var(--ds-brand);
}
.status.failed {
  color: var(--ds-danger);
}
.acts {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.act {
  border: 1px solid transparent;
  background: transparent;
  color: var(--ds-muted);
  height: 30px;
  min-width: 30px;
  padding: 0 8px;
  border-radius: 8px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 600;
}
.card.rail .act {
  padding: 0;
  width: 30px;
}
.act:hover:not(:disabled) {
  background: var(--ds-brand-soft);
  color: var(--ds-brand);
  border-color: rgba(0, 138, 231, 0.18);
}
.act.primary {
  background: var(--ds-brand);
  border-color: var(--ds-brand);
  color: #fff;
}
.act.primary:hover:not(:disabled) {
  background: var(--ds-brand-hover);
  border-color: var(--ds-brand-hover);
  color: #fff;
}
.act:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
</style>
