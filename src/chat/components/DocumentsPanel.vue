<script setup lang="ts">
import { ref, watch } from 'vue'
import DocumentList from './DocumentList.vue'
import FilePreviewPanel from './FilePreviewPanel.vue'
import { previewFromDocument, type PreviewFile } from '../preview-file'
import type { ChatDocumentItem } from '../api'

const props = defineProps<{ active: boolean }>()
const previewFile = ref<PreviewFile | null>(null)

watch(
  () => props.active,
  (v) => {
    if (!v) previewFile.value = null
  },
)

function onSelect(row: ChatDocumentItem) {
  const p = previewFromDocument(row)
  p.downloadVia = row.origin === 'export' && row.ticket ? 'export' : 'document'
  previewFile.value = p
}
</script>

<template>
  <section class="docs">
    <header class="head">
      <div>
        <h2>文档中心</h2>
        <p>左侧浏览全部导出与上传文件，右侧在线预览；可按文件名与时间筛选</p>
      </div>
    </header>
    <div class="body">
      <DocumentList
        :active="active"
        :selected-id="previewFile?.id ?? null"
        @select="onSelect"
      />
      <FilePreviewPanel
        class="preview-wrap"
        :file="previewFile"
        hide-header
        empty-hint="单击左侧文件以预览"
      />
    </div>
  </section>
</template>

<style scoped>
.docs {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--ds-page);
}
.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 24px 12px;
  border-bottom: 1px solid var(--ds-line);
  flex-wrap: wrap;
}
.head h2 {
  margin: 0 0 4px;
  font-size: 18px;
  color: var(--ds-title);
  font-weight: 650;
}
.head p {
  margin: 0;
  font-size: 13px;
  color: var(--ds-muted);
}
.body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(280px, 1fr) minmax(320px, 1.1fr);
  gap: 16px;
  padding: 16px 24px 24px;
}
.preview-wrap {
  min-width: 0;
  min-height: 0;
  height: 100%;
  border: 1px solid var(--ds-line);
  border-radius: 12px;
  overflow: hidden;
  background: #fff;
}
@media (max-width: 900px) {
  .body {
    grid-template-columns: 1fr;
    overflow-y: auto;
  }
  .body :deep(.col) {
    min-height: 360px;
  }
  .preview-wrap {
    min-height: 420px;
  }
}
</style>