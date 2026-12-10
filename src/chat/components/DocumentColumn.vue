<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Document, Download } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { downloadDocumentFile, listDocuments, type ChatDocumentItem } from '../api'
import {
  createdFromForPreset,
  type DocumentTimePreset,
} from '../document-time-preset'
import { errorMessage } from '../../shared/http'

const props = defineProps<{
  origin: 'export' | 'upload'
  title: string
  active: boolean
}>()

const PAGE_SIZE = 20
const nextPage = ref(1)
const items = ref<ChatDocumentItem[]>([])
const total = ref(0)
const loading = ref(false)
const loadingMore = ref(false)
const qDraft = ref('')
const qApplied = ref('')
const timePreset = ref<DocumentTimePreset>('all')

let debounceTimer: ReturnType<typeof setTimeout> | null = null
let loadSeq = 0

const hasMore = computed(() => items.value.length < total.value)
const showIndex = computed(() => props.origin === 'upload')

const timeOptions: { key: DocumentTimePreset; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'today', label: '今天' },
  { key: '7d', label: '近7天' },
  { key: '30d', label: '近30天' },
]

function sizeLabel(n: number) {
  if (!n) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

function formatTime(iso?: string | null) {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  return new Date(t).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function indexLabel(row: ChatDocumentItem) {
  const status = (row.index_status || '').toLowerCase()
  if (!status || status === 'skipped') return ''
  if (status === 'ready') {
    const n = row.row_count
    return typeof n === 'number' && n > 0 ? `已索引 · ${n} 行` : '已索引'
  }
  if (status === 'pending' || status === 'running') return '表格解析中'
  if (status === 'failed') return row.index_error ? `索引失败：${row.index_error}` : '索引失败'
  return status
}

async function load(reset: boolean) {
  if (!reset) {
    if (!hasMore.value || loadingMore.value || loading.value) return
  }
  const seq = ++loadSeq
  if (reset) {
    nextPage.value = 1
    loading.value = true
  } else {
    loadingMore.value = true
  }
  try {
    const createdFrom = createdFromForPreset(timePreset.value)
    const page = nextPage.value
    const opts = {
      q: qApplied.value || undefined,
      createdFrom,
    }
    const res = await listDocuments(page, PAGE_SIZE, props.origin, opts)
    if (seq !== loadSeq) return
    total.value = res.total
    items.value = reset ? res.items : items.value.concat(res.items)
    nextPage.value = page + 1
  } catch (e) {
    if (seq === loadSeq) ElMessage.error(errorMessage(e))
  } finally {
    if (seq === loadSeq) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

function onQInput() {
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    qApplied.value = qDraft.value.trim()
    void load(true)
  }, 300)
}

function setTimePreset(key: DocumentTimePreset) {
  if (timePreset.value === key) return
  timePreset.value = key
  void load(true)
}

function onScroll(ev: Event) {
  const el = ev.target as HTMLElement | null
  if (!el) return
  const remain = el.scrollHeight - el.scrollTop - el.clientHeight
  if (remain <= 72) void load(false)
}

async function onDownload(row: ChatDocumentItem) {
  try {
    const name = row.filename || '文件'
    await downloadDocumentFile(row.file_id, name)
  } catch (e) {
    ElMessage.error(errorMessage(e))
  }
}

watch(
  () => props.active,
  (v) => {
    if (v) void load(true)
  },
)

onMounted(() => {
  if (props.active) void load(true)
})

onUnmounted(() => {
  if (debounceTimer) clearTimeout(debounceTimer)
})
</script>

<template>
  <section class="col">
    <header class="col-head">
      <h3 class="col-title">
        {{ title }}
        <span class="count">{{ total }}</span>
      </h3>
      <input
        v-model="qDraft"
        type="search"
        class="q-input"
        placeholder="按文件名搜索"
        :aria-label="`${title}文件名搜索`"
        @input="onQInput"
      />
      <div class="time-row" role="group" :aria-label="`${title}时间筛选`">
        <button
          v-for="opt in timeOptions"
          :key="opt.key"
          type="button"
          :class="['time-btn', { active: timePreset === opt.key }]"
          @click="setTimePreset(opt.key)"
        >
          {{ opt.label }}
        </button>
      </div>
    </header>

    <div v-loading="loading" class="col-body" @scroll.passive="onScroll">
      <ul v-if="items.length" class="list">
        <li v-for="row in items" :key="row.file_id" class="item">
          <el-icon class="ico"><Document /></el-icon>
          <div class="meta">
            <span class="name" :title="row.filename">{{ row.filename || '文件' }}</span>
            <span class="sub">
              {{ sizeLabel(row.size_bytes) }} · {{ formatTime(row.created_at) }}
              <template v-if="showIndex && indexLabel(row)"> · {{ indexLabel(row) }}</template>
            </span>
          </div>
          <button type="button" class="dl" @click="onDownload(row)">
            <el-icon><Download /></el-icon>
            下载
          </button>
        </li>
      </ul>
      <p v-else-if="!loading" class="empty">暂无文件</p>
      <p v-if="items.length && loadingMore" class="hint">加载中…</p>
      <p v-else-if="items.length && !hasMore" class="hint">没有更多了</p>
    </div>
  </section>
</template>

<style scoped>
.col {
  min-width: 0;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--ds-line);
  border-radius: 12px;
  background: #fff;
  overflow: hidden;
}
.col-head {
  flex-shrink: 0;
  padding: 14px 14px 10px;
  border-bottom: 1px solid var(--ds-line);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.col-title {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
  color: var(--ds-title);
  display: flex;
  align-items: center;
  gap: 8px;
}
.count {
  font-size: 12px;
  font-weight: 600;
  color: var(--ds-muted);
  background: var(--ds-brand-soft);
  border-radius: 999px;
  padding: 1px 8px;
}
.q-input {
  height: 32px;
  border: 1px solid var(--ds-line);
  border-radius: 8px;
  padding: 0 10px;
  font-size: 13px;
  color: var(--ds-title);
  outline: none;
  background: var(--ds-page);
}
.q-input:focus {
  border-color: var(--ds-brand);
}
.time-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.time-btn {
  border: 1px solid var(--ds-line);
  background: #fff;
  color: var(--ds-muted);
  border-radius: 999px;
  height: 26px;
  padding: 0 10px;
  font-size: 12px;
  cursor: pointer;
}
.time-btn.active {
  border-color: var(--ds-brand);
  background: var(--ds-brand-soft);
  color: var(--ds-brand);
  font-weight: 600;
}
.col-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 12px;
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--ds-line);
  border-radius: 10px;
  background: #fff;
}
.ico {
  color: var(--ds-brand);
  flex-shrink: 0;
}
.meta {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.name {
  font-size: 14px;
  color: var(--ds-title);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sub {
  font-size: 12px;
  color: var(--ds-muted);
}
.dl {
  border: none;
  background: var(--ds-brand-soft);
  color: var(--ds-brand);
  border-radius: 8px;
  height: 32px;
  padding: 0 10px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  flex-shrink: 0;
}
.dl:hover {
  background: var(--ds-brand);
  color: #fff;
}
.empty,
.hint {
  margin: 8px 0 0;
  text-align: center;
  color: var(--ds-muted);
  font-size: 13px;
}
</style>
