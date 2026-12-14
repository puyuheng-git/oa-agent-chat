<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import DOMPurify from 'dompurify'
import { Download } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import {
  downloadDocumentFile,
  downloadExportFile,
  downloadOwnedFile,
  fetchDocumentFileBlob,
  fetchExportFileBlob,
  fetchOwnedFileBlob,
} from '../api'
import { csvToPreviewHtml, docxToPreviewHtml, xlsxToPreviewHtml } from '../office-local-preview'
import {
  canUseOfficeOnline,
  exportDownloadAbsoluteUrl,
  officeOnlineViewerUrl,
  type PreviewFile,
} from '../preview-file'
import { ApiError, errorMessage } from '../../shared/http'

const props = withDefaults(
  defineProps<{
    file: PreviewFile | null
    emptyHint?: string
    /** 隐藏面板内文件名/下载顶栏（由外层 chrome 或列表承担） */
    hideHeader?: boolean
  }>(),
  { emptyHint: '在对话或文档列表中点「预览」打开文件', hideHeader: false },
)

const loading = ref(false)
const error = ref('')
const objectUrl = ref('')
const textBody = ref('')
const officeHtml = ref('')
let previewLoadSeq = 0

function isBlobPreviewKind(kind: PreviewFile['kind']): boolean {
  return (
    kind === 'image' ||
    kind === 'pdf' ||
    kind === 'markdown' ||
    kind === 'csv' ||
    kind === 'xlsx' ||
    kind === 'docx'
  )
}

async function loadPreviewBlob(f: PreviewFile): Promise<Blob> {
  // 面板内预览一律走鉴权拉 Blob；匿名绝对 URL 仅给可选的 Office Online iframe 用。
  const via = f.downloadVia
  if ((via === 'export' || !via) && f.exportTicket) {
    const ticket = f.exportTicket
    return fetchExportFileBlob(ticket)
  }
  if (via === 'document' && f.fileId) {
    const fileId = f.fileId
    return fetchDocumentFileBlob(fileId)
  }
  if (f.fileId) {
    const fileId = f.fileId
    // 上传附件：优先 /files；失败再试文档中心下载（兼容不同入口）
    if (via === 'owned' || !via) {
      try {
        return await fetchOwnedFileBlob(fileId)
      } catch (e) {
        try {
          return await fetchDocumentFileBlob(fileId)
        } catch {
          throw e
        }
      }
    }
    return fetchOwnedFileBlob(fileId)
  }
  throw new ApiError(400, 'PREVIEW_UNAVAILABLE', '暂无法加载预览，请下载后查看')
}

function revoke() {
  // 仅回收本面板 createObjectURL 出来的地址；localPreviewUrl 由消息组件管理
  const url = objectUrl.value
  const local = props.file?.localPreviewUrl
  if (url && url.startsWith('blob:') && url !== local) {
    URL.revokeObjectURL(url)
  }
  objectUrl.value = ''
}

const officeSrc = computed(() => {
  const f = props.file
  if (!f || !canUseOfficeOnline(f) || !f.exportTicket) return ''
  const abs = exportDownloadAbsoluteUrl(f.exportTicket)
  return officeOnlineViewerUrl(abs)
})

watch(
  () => props.file,
  async (f) => {
    const seq = ++previewLoadSeq
    revoke()
    textBody.value = ''
    officeHtml.value = ''
    error.value = ''
    if (!f) {
      loading.value = false
      return
    }
    // 仅显式开启且公网 URL 时才走微软 iframe；否则本地解析 xlsx/docx。
    if (canUseOfficeOnline(f)) {
      loading.value = false
      return
    }
    // 本地缩略图（刚上传的图片）可直接展示，无需再请求
    if (f.kind === 'image' && f.localPreviewUrl) {
      objectUrl.value = f.localPreviewUrl
      loading.value = false
      return
    }
    if (!isBlobPreviewKind(f.kind)) {
      loading.value = false
      return
    }
    if (!f.fileId && !f.exportTicket) {
      loading.value = false
      error.value = '文件尚未就绪，请稍后再试或重新上传'
      return
    }
    loading.value = true
    try {
      const blob = await loadPreviewBlob(f)
      if (seq !== previewLoadSeq) return
      if (f.kind === 'markdown') {
        const text = await blob.text()
        if (seq !== previewLoadSeq) return
        textBody.value = text
      } else if (f.kind === 'csv') {
        const text = await blob.text()
        if (seq !== previewLoadSeq) return
        officeHtml.value = DOMPurify.sanitize(csvToPreviewHtml(text))
      } else if (f.kind === 'xlsx') {
        const buf = await blob.arrayBuffer()
        if (seq !== previewLoadSeq) return
        officeHtml.value = DOMPurify.sanitize(xlsxToPreviewHtml(buf))
      } else if (f.kind === 'docx') {
        const buf = await blob.arrayBuffer()
        const html = await docxToPreviewHtml(buf)
        if (seq !== previewLoadSeq) return
        officeHtml.value = DOMPurify.sanitize(html)
      } else {
        objectUrl.value = URL.createObjectURL(blob)
      }
    } catch (e) {
      if (seq !== previewLoadSeq) return
      error.value = errorMessage(e)
    } finally {
      if (seq === previewLoadSeq) loading.value = false
    }
  },
  { immediate: true },
)

onUnmounted(() => revoke())

async function onDownload() {
  const f = props.file
  if (!f) return
  try {
    const via = f.downloadVia
    if (via === 'export' && f.exportTicket) {
      const ticket = f.exportTicket
      await downloadExportFile(ticket, f.name)
    } else if (via === 'owned' && f.fileId) {
      const fileId = f.fileId
      await downloadOwnedFile(fileId, f.name)
    } else if (via === 'document' && f.fileId) {
      const fileId = f.fileId
      await downloadDocumentFile(fileId, f.name)
    } else if (f.exportTicket) {
      const ticket = f.exportTicket
      await downloadExportFile(ticket, f.name)
    } else {
      ElMessage.info('暂无下载地址')
    }
  } catch (e) {
    ElMessage.error(errorMessage(e))
  }
}

defineExpose({ download: onDownload })
</script>

<template>
  <div class="preview-panel">
    <header v-if="file && !hideHeader" class="head">
      <div class="titles">
        <h3 class="name" :title="file.name">{{ file.name }}</h3>
        <p class="meta">
          {{ file.kind.toUpperCase() }} ·
          {{ file.source === 'export' ? '导出' : file.source === 'upload' ? '上传' : '产物' }}
        </p>
      </div>
      <button type="button" class="dl" @click="onDownload">
        <el-icon><Download /></el-icon>
        下载
      </button>
    </header>

    <div class="body">
      <div v-if="!file" class="empty">
        <p>{{ emptyHint }}</p>
        <p class="hint">支持图片、文本 / Markdown、PDF、Word、Excel</p>
      </div>
      <div v-else-if="loading" class="empty">加载中…</div>
      <div v-else-if="error" class="empty">{{ error }}</div>
      <iframe v-else-if="officeSrc" class="frame" :src="officeSrc" title="Office 预览" />
      <div v-else-if="officeHtml" class="office" v-html="officeHtml" />
      <img v-else-if="objectUrl && file.kind === 'image'" class="img" :src="objectUrl" :alt="file.name" />
      <iframe v-else-if="objectUrl && file.kind === 'pdf'" class="frame" :src="objectUrl" title="PDF 预览" />
      <pre v-else-if="textBody" class="text">{{ textBody }}</pre>
      <div v-else class="empty">
        <p>该文件暂不支持在线预览</p>
        <button type="button" class="dl secondary" @click="onDownload">下载后查看</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.preview-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: transparent;
}
.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 16px 12px;
  border-bottom: 1px solid rgba(220, 230, 241, 0.75);
  flex-shrink: 0;
  background: rgba(255, 255, 255, 0.62);
  backdrop-filter: blur(14px) saturate(1.2);
  -webkit-backdrop-filter: blur(14px) saturate(1.2);
}
.titles {
  min-width: 0;
  flex: 1;
}
.name {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  color: var(--ds-title);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.meta {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--ds-muted);
}
.dl {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid var(--ds-line);
  border-radius: var(--ds-radius-sm);
  background: #fff;
  font-size: 13px;
  color: var(--ds-body);
  cursor: pointer;
}
.dl:hover {
  border-color: var(--ds-brand);
  color: var(--ds-brand);
}
.dl.secondary {
  margin-top: 8px;
}
.body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
}
.empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px;
  text-align: center;
  font-size: 14px;
  color: var(--ds-body);
}
.hint {
  margin: 8px 0 0;
  font-size: 13px;
  color: var(--ds-muted);
  max-width: 280px;
  line-height: 1.5;
}
.frame,
.img {
  flex: 1;
  width: 100%;
  height: 100%;
  min-height: 0;
  border: none;
  background: #fff;
}
.img {
  object-fit: contain;
}
.text {
  flex: 1;
  margin: 0;
  padding: 16px;
  overflow: auto;
  font-size: 13px;
  line-height: 1.55;
  color: var(--ds-body);
  white-space: pre-wrap;
  word-break: break-word;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  background: #fff;
}
.office {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 12px 16px 20px;
  background: #fff;
  color: var(--ds-body);
  font-size: 13px;
  line-height: 1.55;
}
.office :deep(.office-note) {
  margin: 0 0 10px;
  font-size: 12px;
  color: var(--ds-muted);
}
.office :deep(.office-empty) {
  margin: 24px 0;
  text-align: center;
  color: var(--ds-muted);
}
.office :deep(.office-table-wrap) {
  overflow: auto;
  border: 1px solid var(--ds-line);
  border-radius: 8px;
}
.office :deep(.office-table) {
  border-collapse: collapse;
  width: max-content;
  min-width: 100%;
  table-layout: auto;
  font-size: 12px;
}
.office :deep(.office-table th),
.office :deep(.office-table td) {
  border: 1px solid var(--ds-line);
  padding: 6px 10px;
  text-align: left;
  vertical-align: top;
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
  min-width: 72px;
  max-width: 420px;
}
.office :deep(.office-table th) {
  background: var(--ds-brand-soft);
  color: var(--ds-title);
  font-weight: 650;
  position: sticky;
  top: 0;
  z-index: 1;
}
.office :deep(.office-docx) {
  max-width: 100%;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.office :deep(.office-docx p),
.office :deep(.office-docx li),
.office :deep(.office-docx h1),
.office :deep(.office-docx h2),
.office :deep(.office-docx h3),
.office :deep(.office-docx h4) {
  margin: 0 0 0.75em;
  max-width: 100%;
}
.office :deep(.office-docx img) {
  display: block;
  max-width: 100%;
  height: auto;
}
.office :deep(.office-docx table) {
  border-collapse: collapse;
  margin: 8px 0;
  width: 100%;
  max-width: 100%;
  table-layout: fixed;
}
.office :deep(.office-docx td),
.office :deep(.office-docx th) {
  border: 1px solid var(--ds-line);
  padding: 4px 8px;
  word-break: break-word;
  overflow-wrap: anywhere;
  vertical-align: top;
}
</style>