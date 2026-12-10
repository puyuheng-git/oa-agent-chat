# Chat File Preview + Documents Center Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 对话页右侧叠放「任务检查器 / 文件预览」并用左上角可折叠菜单切换；文档中心改为左统一列表 + 右预览；两侧共用 `FilePreviewPanel`；导出 Word/Excel 走 Office Online；`GET /exports/{ticket}` 去 Bearer。

**Architecture:** 抽出 `PreviewFile` 适配层与 `FilePreviewPanel`；对话页用 `RightRail` 叠放 TaskInspector 与预览；文档中心左列表混排上传/导出；后端导出下载仅凭 ticket 匿名可读。

**Tech Stack:** Vue 3 + TypeScript + Element Plus + Vitest（`oa-agent-chat`）；FastAPI + SQLAlchemy + pytest（`oa-langGraph`）。

**Spec:** `docs/superpowers/specs/2026-12-10-chat-file-preview-design.md`

## Global Constraints

- 对话页右栏：任务与预览**叠放**，菜单只切换显示；菜单在右栏**左上角**，可折叠。
- 预览为**单文件选中**；未选中空态；双击打开右栏并切到预览。
- 双击入口：检查器产物、用户附件、助手导出链接。
- 文档中心：左混排列表（标签区分上传/导出）+ 右预览；与对话页**共用组件与类型**，**不共享**运行时选中。
- Office Online：仅有 `exportTicket` 的 Word/Excel；`src` 为匿名导出绝对 URL。
- `GET /v1/chat/exports/{ticket}` 去掉 Bearer；附件/文档下载保持登录。
- 离开文档中心清空该页 `previewFile`。
- 废弃对话路径上的 `DocumentPreviewDrawer`。
- 提交信息用中文、类型前缀；**用户未明确要求则不要 commit**。
- 测试：`npx vitest run <path>`；`pytest backend/tests/<file> -q`（backend venv）。

---

## File Structure

| 文件 | 职责 |
|------|------|
| `oa-langGraph/backend/oa_agent/executor/builtin_runtime.py` | 新增按 ticket 读取导出（不校验 oa） |
| `oa-langGraph/backend/oa_agent/chat/router.py` | `download_export` 去 `chat_auth` |
| `oa-langGraph/backend/tests/test_export_anonymous.py` | 匿名导出单测（本地；可能被 gitignore） |
| `oa-agent-chat/src/chat/preview-file.ts` | `PreviewFile`、适配器、Office URL、kind 推断 |
| `oa-agent-chat/src/chat/preview-file.spec.ts` | 纯函数单测 |
| `oa-agent-chat/src/chat/components/FilePreviewPanel.vue` | 共用预览 UI |
| `oa-agent-chat/src/chat/components/RightRail.vue` | 叠放 + 悬浮菜单 + mode |
| `oa-agent-chat/src/chat/components/AppLayout.vue` | 挂 RightRail，透传 preview 事件 |
| `oa-agent-chat/src/chat/App.vue` | `railMode` / `previewFile` / 打开右栏 |
| `oa-agent-chat/src/chat/components/TaskInspector.vue` | 去 Drawer；预览/双击上抛 |
| `oa-agent-chat/src/chat/components/ArtifactCard.vue` | 支持 dblclick |
| `oa-agent-chat/src/chat/components/UserMessage.vue` | 附件双击预览 |
| `oa-agent-chat/src/chat/components/AssistantMessage.vue` | 导出链接双击预览 |
| `oa-agent-chat/src/chat/components/DocumentsPanel.vue` | 左列表 + 右预览 |
| `oa-agent-chat/src/chat/components/DocumentList.vue` | 混排列表（由 DocumentColumn 演化） |
| `oa-agent-chat/src/chat/api.ts` | 可选：`exportDownloadPath` / 注释更新 |

---

### Task 1: 导出去 Bearer（仅凭 ticket）

**Files:**
- Modify: `E:/python_project/oa-langGraph/backend/oa_agent/executor/builtin_runtime.py`
- Modify: `E:/python_project/oa-langGraph/backend/oa_agent/chat/router.py`
- Create: `E:/python_project/oa-langGraph/backend/tests/test_export_anonymous.py`

**Interfaces:**
- Produces: `BuiltinRuntime.get_export_by_ticket(ticket: str) -> tuple[bytes, str] | None` — 校验 ticket 格式与 `origin=="export"`，**不**校验 oa；不删行
- Consumes: 现有 `ExportFile`、storage `get`
- 保留 `take_export(ticket, oa)` 给企微等仍带身份的调用方

- [ ] **Step 1: Write failing test**

```python
# backend/tests/test_export_anonymous.py
from oa_agent.executor.builtin_runtime import BuiltinRuntime

def test_get_export_by_ticket_rejects_bad_ticket():
    # 用最小 stub：无 session_factory 时应返回 None
    rt = BuiltinRuntime.__new__(BuiltinRuntime)
    rt.tenant_id = "t"
    rt.session_factory = None
    assert BuiltinRuntime.get_export_by_ticket(rt, "not-a-valid-ticket") is None
```

（若环境难构造 Runtime，可改为测 router 依赖注入：断言路由函数签名不再要求 `ChatAuth`，并用 monkeypatch `get_export_by_ticket`。）

更稳妥的路由级测试：

```python
# backend/tests/test_export_anonymous.py
import inspect
from oa_agent.chat import router as chat_router

def test_download_export_has_no_chat_auth_dependency():
    sig = inspect.signature(chat_router.download_export)
    assert "auth" not in sig.parameters
```

- [ ] **Step 2: Run test — expect FAIL**

Run: `pytest backend/tests/test_export_anonymous.py -q`  
Expected: FAIL（仍有 `auth` 参数）

- [ ] **Step 3: Implement `get_export_by_ticket`**

在 `builtin_runtime.py` 的 `take_export` 旁新增：

```python
def get_export_by_ticket(self, ticket: str) -> tuple[bytes, str] | None:
    """仅凭 ticket 读取导出对象（匿名预览/下载）。不删行。"""
    if not _TICKET_RE.match(ticket or ""):
        return None
    store = self._export_store()
    if store is None or self.session_factory is None:
        return None
    try:
        with self.session_factory() as db:
            row = db.execute(
                sa.select(ExportFile).where(
                    ExportFile.tenant_id == self.tenant_id,
                    ExportFile.ticket == ticket,
                )
            ).scalar_one_or_none()
            if row is None or row.origin != "export":
                return None
            storage, object_key, filename = row.storage, row.object_key, row.filename
        data = store.get(storage, object_key)
    except Exception as exc:
        log.warning("export read failed: %s", type(exc).__name__)
        return None
    return data, filename or "导出.txt"
```

- [ ] **Step 4: Change router**

```python
@router.get("/exports/{ticket}")
def download_export(ticket: str, request: Request):
    """匿名下载导出文件；ticket 即能力密钥。不存在则 404。"""
    from oa_agent.executor.builtin_runtime import build_builtin_runtime

    taken = build_builtin_runtime(get_runtime(request)).get_export_by_ticket(ticket)
    if taken is None:
        raise AppError(404, "NOT_FOUND", "文件不存在")
    data, filename = taken
    media = "application/octet-stream"
    lower = filename.lower()
    if lower.endswith(".xlsx"):
        media = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    elif lower.endswith(".docx"):
        media = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    elif lower.endswith(".pdf"):
        media = "application/pdf"
    return Response(
        content=data,
        media_type=media,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"},
    )
```

更新函数上方注释；前端 `downloadExportFile` 可继续带 Bearer（多带无害）或后续去掉。

- [ ] **Step 5: Run test — expect PASS**

Run: `pytest backend/tests/test_export_anonymous.py -q`  
Expected: PASS

---

### Task 2: `PreviewFile` 模型与 Office URL

**Files:**
- Create: `E:/python_project/oa-agent-chat/src/chat/preview-file.ts`
- Create: `E:/python_project/oa-agent-chat/src/chat/preview-file.spec.ts`

**Interfaces:**
- Produces:
  - `PreviewFile`：`{ id, name, kind: ArtifactKind, source: 'export'|'upload'|'artifact', exportTicket?: string, fileId?: string, mime?: string, sizeLabel?: string }`
  - `inferPreviewKind(name: string, mime?: string): ArtifactKind`
  - `exportDownloadAbsoluteUrl(ticket: string, pageOrigin?: string): string`
  - `officeOnlineViewerUrl(absoluteFileUrl: string): string`
  - `canUseOfficeOnline(file: PreviewFile): boolean` — kind 为 `docx`|`xlsx` 且有 `exportTicket`
  - `previewFromArtifact(a: ArtifactFile): PreviewFile`
  - `previewFromAttachment(a: PendingAttachment): PreviewFile`
  - `previewFromDocument(d: ChatDocumentItem): PreviewFile`
- Consumes: `ArtifactFile`、`PendingAttachment`、`ChatDocumentItem`、`apiUrl`、`getApiBaseUrl`

- [ ] **Step 1: Write failing tests**

```ts
// src/chat/preview-file.spec.ts
import { describe, expect, it } from 'vitest'
import {
  canUseOfficeOnline,
  exportDownloadAbsoluteUrl,
  inferPreviewKind,
  officeOnlineViewerUrl,
  previewFromDocument,
} from './preview-file'

describe('inferPreviewKind', () => {
  it('maps extensions', () => {
    expect(inferPreviewKind('a.png')).toBe('image')
    expect(inferPreviewKind('a.md')).toBe('markdown')
    expect(inferPreviewKind('a.txt')).toBe('markdown')
    expect(inferPreviewKind('a.pdf')).toBe('pdf')
    expect(inferPreviewKind('a.docx')).toBe('docx')
    expect(inferPreviewKind('a.xlsx')).toBe('xlsx')
    expect(inferPreviewKind('a.bin')).toBe('generic')
  })
})

describe('office urls', () => {
  it('builds absolute export url from relative api base', () => {
    const u = exportDownloadAbsoluteUrl('tick-1', 'https://chat.example.com')
    expect(u).toContain('https://')
    expect(u).toContain('/v1/chat/exports/')
    expect(u).toContain(encodeURIComponent('tick-1'))
  })

  it('wraps office online', () => {
    const src = 'https://api.example.com/v1/chat/exports/t1'
    const u = officeOnlineViewerUrl(src)
    expect(u.startsWith('https://view.officeapps.live.com/op/view.aspx?src=')).toBe(true)
    expect(u).toContain(encodeURIComponent(src))
  })

  it('office only when export ticket + office kind', () => {
    expect(
      canUseOfficeOnline({
        id: '1',
        name: 'a.xlsx',
        kind: 'xlsx',
        source: 'export',
        exportTicket: 't',
      }),
    ).toBe(true)
    expect(
      canUseOfficeOnline({
        id: '2',
        name: 'a.xlsx',
        kind: 'xlsx',
        source: 'upload',
        fileId: 'f1',
      }),
    ).toBe(false)
  })
})

describe('previewFromDocument', () => {
  it('maps export ticket', () => {
    const p = previewFromDocument({
      file_id: 'f1',
      filename: '报税.xlsx',
      size_bytes: 10,
      origin: 'export',
      ticket: 'tk',
    })
    expect(p.kind).toBe('xlsx')
    expect(p.exportTicket).toBe('tk')
    expect(p.source).toBe('export')
  })
})
```

- [ ] **Step 2: Run — expect FAIL**

Run: `npx vitest run src/chat/preview-file.spec.ts`  
Expected: FAIL（模块不存在）

- [ ] **Step 3: Implement `preview-file.ts`**

```ts
import { apiUrl } from '../shared/http'
import type { ChatDocumentItem } from './api'
import type { ArtifactFile, ArtifactKind, PendingAttachment } from './types'

export type PreviewSource = 'export' | 'upload' | 'artifact'

export interface PreviewFile {
  id: string
  name: string
  kind: ArtifactKind
  source: PreviewSource
  exportTicket?: string
  fileId?: string
  mime?: string
  sizeLabel?: string
}

export function inferPreviewKind(name: string, mime?: string): ArtifactKind {
  const m = (mime || '').toLowerCase()
  if (m.startsWith('image/')) return 'image'
  if (m === 'application/pdf') return 'pdf'
  const n = (name || '').toLowerCase()
  if (/\.(png|jpe?g|webp|gif)$/.test(n)) return 'image'
  if (/\.(md|markdown|txt|csv|json|log)$/.test(n)) return 'markdown'
  if (/\.pdf$/.test(n)) return 'pdf'
  if (/\.docx$/.test(n)) return 'docx'
  if (/\.xlsx$/.test(n)) return 'xlsx'
  if (/\.csv$/.test(n)) return 'csv'
  return 'generic'
}

export function exportDownloadAbsoluteUrl(ticket: string, pageOrigin?: string): string {
  const path = apiUrl(`/v1/chat/exports/${encodeURIComponent(ticket)}`)
  if (/^https?:\/\//i.test(path)) return path
  const origin = pageOrigin ?? (typeof window !== 'undefined' ? window.location.origin : '')
  return `${origin}${path}`
}

export function officeOnlineViewerUrl(absoluteFileUrl: string): string {
  return `https://view.officeapps.live.com/op/view.aspx?src=${encodeURIComponent(absoluteFileUrl)}`
}

export function canUseOfficeOnline(file: PreviewFile): boolean {
  return !!file.exportTicket && (file.kind === 'docx' || file.kind === 'xlsx')
}

export function previewFromArtifact(a: ArtifactFile): PreviewFile {
  return {
    id: a.id,
    name: a.name,
    kind: a.kind,
    source: a.exportTicket ? 'export' : 'artifact',
    exportTicket: a.exportTicket,
    sizeLabel: a.sizeLabel,
  }
}

export function previewFromAttachment(a: PendingAttachment): PreviewFile {
  return {
    id: a.id,
    name: a.name,
    kind: inferPreviewKind(a.name, a.mime),
    source: 'upload',
    fileId: a.id,
    mime: a.mime,
  }
}

export function previewFromDocument(d: ChatDocumentItem): PreviewFile {
  const origin = d.origin === 'export' ? 'export' : 'upload'
  return {
    id: d.file_id,
    name: d.filename || '文件',
    kind: inferPreviewKind(d.filename || '', d.media_kind || undefined),
    source: origin,
    exportTicket: d.ticket || undefined,
    fileId: d.file_id,
    sizeLabel: undefined,
  }
}
```

说明：纯文本也归 `markdown` kind，面板内用 `<pre>` 或轻量 md 渲染均可。

- [ ] **Step 4: Run — expect PASS**

Run: `npx vitest run src/chat/preview-file.spec.ts`  
Expected: PASS

---

### Task 3: `FilePreviewPanel`

**Files:**
- Create: `E:/python_project/oa-agent-chat/src/chat/components/FilePreviewPanel.vue`

**Interfaces:**
- Consumes: `PreviewFile`、`canUseOfficeOnline`、`exportDownloadAbsoluteUrl`、`officeOnlineViewerUrl`、`fetchOwnedFileBlob`、`downloadDocumentFile` / `downloadExportFile`、`downloadOwnedFile`
- Props: `file: PreviewFile | null`
- 行为：按 kind 分支；鉴权资源用 Blob；Office 用 iframe

- [ ] **Step 1: Implement panel（无独立单测；联调 + 手工）**

核心结构：

```vue
<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { Download } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import {
  downloadDocumentFile,
  downloadExportFile,
  downloadOwnedFile,
  fetchOwnedFileBlob,
} from '../api'
import {
  canUseOfficeOnline,
  exportDownloadAbsoluteUrl,
  officeOnlineViewerUrl,
  type PreviewFile,
} from '../preview-file'
import { errorMessage } from '../../shared/http'

const props = defineProps<{ file: PreviewFile | null }>()

const loading = ref(false)
const error = ref('')
const objectUrl = ref('')
const textBody = ref('')

function revoke() {
  if (objectUrl.value) {
    URL.revokeObjectURL(objectUrl.value)
    objectUrl.value = ''
  }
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
    revoke()
    textBody.value = ''
    error.value = ''
    if (!f) return
    if (canUseOfficeOnline(f)) return
    // 图片 / pdf / 文本：有 fileId 则鉴权拉 blob；仅有 exportTicket 的非 office 也可 fetch 匿名 URL
    loading.value = true
    try {
      if (f.fileId && (f.kind === 'image' || f.kind === 'pdf' || f.kind === 'markdown' || f.kind === 'csv')) {
        const blob = await fetchOwnedFileBlob(f.fileId)
        if (f.kind === 'markdown' || f.kind === 'csv') {
          textBody.value = await blob.text()
        } else {
          objectUrl.value = URL.createObjectURL(blob)
        }
      } else if (f.exportTicket && (f.kind === 'pdf' || f.kind === 'image' || f.kind === 'markdown')) {
        const resp = await fetch(exportDownloadAbsoluteUrl(f.exportTicket))
        if (!resp.ok) throw new Error('load failed')
        const blob = await resp.blob()
        if (f.kind === 'markdown') textBody.value = await blob.text()
        else objectUrl.value = URL.createObjectURL(blob)
      }
    } catch (e) {
      error.value = errorMessage(e)
    } finally {
      loading.value = false
    }
  },
  { immediate: true },
)

onUnmounted(() => revoke())

async function onDownload() {
  const f = props.file
  if (!f) return
  try {
    if (f.exportTicket) await downloadExportFile(f.exportTicket, f.name)
    else if (f.fileId) await downloadOwnedFile(f.fileId, f.name)
    else ElMessage.info('暂无下载地址')
  } catch (e) {
    ElMessage.error(errorMessage(e))
  }
}
</script>

<template>
  <div class="preview-panel">
    <header v-if="file" class="head">
      <div class="titles">
        <h3 class="name" :title="file.name">{{ file.name }}</h3>
        <p class="meta">{{ file.kind.toUpperCase() }} · {{ file.source === 'export' ? '导出' : file.source === 'upload' ? '上传' : '产物' }}</p>
      </div>
      <button type="button" class="dl" @click="onDownload">
        <el-icon><Download /></el-icon> 下载
      </button>
    </header>

    <div v-if="!file" class="empty">
      <p>双击文件以预览</p>
      <p class="hint">支持图片、文本 / Markdown、PDF；导出的 Word / Excel 可在线预览</p>
    </div>
    <div v-else-if="loading" class="empty">加载中…</div>
    <div v-else-if="error" class="empty">{{ error }}</div>
    <iframe v-else-if="officeSrc" class="frame" :src="officeSrc" title="Office 预览" />
    <img v-else-if="objectUrl && file.kind === 'image'" class="img" :src="objectUrl" :alt="file.name" />
    <iframe v-else-if="objectUrl && file.kind === 'pdf'" class="frame" :src="objectUrl" title="PDF 预览" />
    <pre v-else-if="textBody" class="text">{{ textBody }}</pre>
    <div v-else class="empty">
      <p>该文件暂不支持在线预览</p>
      <button type="button" class="dl" @click="onDownload">下载后查看</button>
    </div>
  </div>
</template>
```

样式：铺满父级、`frame`/`img` 高度 `100%`、header 不收缩。文档中心下载也可用 `downloadDocumentFile(file.fileId)`（上传/导出文档中心行）；实现时：`source==='upload' || (!exportTicket && fileId)` 走 owned/document 下载。文档中心统一用 `downloadDocumentFile`。

调整 `onDownload`：

```ts
if (f.exportTicket) await downloadExportFile(f.exportTicket, f.name)
else if (f.fileId) await downloadDocumentFile(f.fileId, f.name)
```

（`downloadOwnedFile` 与 document download 路径不同；对话附件用 owned，文档中心用 documents。适配时在 `PreviewFile` 可加可选 `downloadVia: 'owned'|'document'|'export'`，或按 `source` 分支：`upload`+对话 → owned；文档中心传入时 `source` upload/export 都用 `downloadDocumentFile`。）

为减少歧义，给 `PreviewFile` 增加：

```ts
downloadVia?: 'export' | 'owned' | 'document'
```

适配时设好；面板只认该字段。

更新 Task 2 类型后同步改 adapters（本 Task 开头可小补 `preview-file.ts`）。

- [ ] **Step 2: 手工确认空态文案与布局不崩**

---

### Task 4: `RightRail` + App 接线

**Files:**
- Create: `E:/python_project/oa-agent-chat/src/chat/components/RightRail.vue`
- Modify: `E:/python_project/oa-agent-chat/src/chat/components/AppLayout.vue`
- Modify: `E:/python_project/oa-agent-chat/src/chat/App.vue`
- Modify: `E:/python_project/oa-agent-chat/src/chat/components/TaskInspector.vue`

**Interfaces:**
- `RightRail` props: `open`, `mode: 'task'|'preview'`, `task`, `threadId`, `previewFile`
- Emits: `update:open`, `update:mode`, `approve`, `reject`, `preview-file`（来自检查器内点击）
- App 持有 `railMode`、`chatPreviewFile`；`openPreview(file)` → `inspectorOpen=true`、`railMode='preview'`、`chatPreviewFile=file`

- [ ] **Step 1: 改 TaskInspector**

- 删除 `DocumentPreviewDrawer` 引用与 `previewOpen`/`previewFile` 本地 drawer 状态。
- `onPreview` 改为 `emit('preview-file', previewFromArtifact(file))`。
- Artifact 区增加 `@dblclick` 同 `onPreview`（在 `ArtifactCard` 上 emit `preview` 或新增 `dblclick`）。

- [ ] **Step 2: 写 RightRail**

```vue
<script setup lang="ts">
import { ref } from 'vue'
import { Fold, Expand, Monitor, Document } from '@element-plus/icons-vue'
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

const menuOpen = ref(true)
</script>

<template>
  <aside v-if="open" class="rail">
    <div :class="['fab', { collapsed: !menuOpen }]">
      <button type="button" class="fab-toggle" :aria-label="menuOpen ? '折叠菜单' : '展开菜单'" @click="menuOpen = !menuOpen">
        <el-icon><Fold v-if="menuOpen" /><Expand v-else /></el-icon>
      </button>
      <div v-if="menuOpen" class="fab-menu">
        <button type="button" :class="{ active: mode === 'task' }" @click="emit('update:mode', 'task')">
          <el-icon><Monitor /></el-icon> 任务检查器
        </button>
        <button type="button" :class="{ active: mode === 'preview' }" @click="emit('update:mode', 'preview')">
          <el-icon><Document /></el-icon> 文件预览
        </button>
      </div>
    </div>

    <TaskInspector
      v-show="mode === 'task'"
      :task="task"
      :open="open"
      :thread-id="threadId"
      @update:open="emit('update:open', $event)"
      @approve="emit('approve', $event)"
      @reject="emit('reject', $event)"
      @preview-file="emit('preview-file', $event)"
    />
    <FilePreviewPanel v-show="mode === 'preview'" :file="previewFile" />
  </aside>
</template>
```

注意：`TaskInspector` 自带 header/关闭；RightRail 的 fab 绝对定位在栏内左上。可用 `position: absolute; left: 8px; top: 8px; z-index: 5`。TaskInspector 宽度改为 `width:100%`（去掉固定 `--ds-inspector-w` 由 rail 承担）。

- [ ] **Step 3: AppLayout 用 RightRail 替换裸 TaskInspector**

透传 `mode`、`previewFile`、`update:mode`、`preview-file`。

- [ ] **Step 4: App.vue**

```ts
const railMode = ref<'task' | 'preview'>('task')
const chatPreviewFile = ref<PreviewFile | null>(null)

function openChatPreview(file: PreviewFile) {
  chatPreviewFile.value = file
  railMode.value = 'preview'
  inspectorOpen.value = true
}
```

绑到 layout。

---

### Task 5: 对话内双击入口

**Files:**
- Modify: `ArtifactCard.vue` — `@dblclick` → `emit('preview', file)`（与预览按钮相同）
- Modify: `UserMessage.vue` — 附件节点 `@dblclick.prevent` → `emit('preview-file', previewFromAttachment(a))`；单击下载逻辑保留
- Modify: `AssistantMessage.vue` — 链接：`click` 下载；`dblclick` 预览（注意浏览器 dblclick 会先触发两次 click——用短延时或仅在 dblclick 里 `preventDefault` 并忽略后续 download；推荐：click 用 250ms 延迟执行下载，dblclick 取消定时器并 emit 预览）
- Modify: `MessageList.vue` / `ChatPanel.vue` / `AppLayout.vue` — 向上透传 `preview-file`

**Interfaces:**
- 事件载荷一律 `PreviewFile`
- 助手导出：从 `parseExportDownloadHref` + `exportFile` 拼 `previewFromArtifact(exportArtifact(...))` 或手写 `{ exportTicket, name, kind }`

- [ ] **Step 1: ArtifactCard 增加根节点 `@dblclick="$emit('preview', file)"`**

- [ ] **Step 2: UserMessage emit + ChatPanel 透传**

- [ ] **Step 3: AssistantMessage 单击/双击分离**

```ts
let clickTimer: ReturnType<typeof setTimeout> | null = null

function onMdClick(e: MouseEvent) {
  const a = (e.target as HTMLElement)?.closest?.('a')
  if (!a) { /* 其它原逻辑 */ return }
  const parsed = parseExportDownloadHref(a.getAttribute('href') || '')
  if (!parsed) return
  e.preventDefault()
  if (clickTimer) clearTimeout(clickTimer)
  clickTimer = setTimeout(() => {
    clickTimer = null
    void doDownload(parsed.ticket, a)
  }, 250)
}

function onMdDblClick(e: MouseEvent) {
  const a = (e.target as HTMLElement)?.closest?.('a')
  if (!a) return
  const parsed = parseExportDownloadHref(a.getAttribute('href') || '')
  if (!parsed) return
  e.preventDefault()
  if (clickTimer) {
    clearTimeout(clickTimer)
    clickTimer = null
  }
  const name = exportFile.value?.name || a.textContent?.trim() || '导出.xlsx'
  const art = exportFile.value
  emit(
    'preview-file',
    art && art.exportTicket === parsed.ticket
      ? previewFromArtifact(art)
      : {
          id: parsed.ticket,
          name,
          kind: inferPreviewKind(name),
          source: 'export',
          exportTicket: parsed.ticket,
          downloadVia: 'export',
        },
  )
}
```

- [ ] **Step 4: 手工验证三条入口**

---

### Task 6: 文档中心左列表 + 右预览

**Files:**
- Create/Modify: `DocumentList.vue`（可由 `DocumentColumn.vue` 改名演化：去掉 `origin` 必填，改为可选；列表项显示标签）
- Modify: `DocumentsPanel.vue`
- 可删除双栏并排用法；`DocumentColumn.vue` 若不再用则删除或改为 re-export

**Interfaces:**
- `DocumentList`：`active: boolean`；内部 `listDocuments(page, size, undefined, { q, createdFrom })`
- 行：`origin` 标签；`@select` / 单击 → `previewFromDocument(row)`；下载仍 `downloadDocumentFile`
- `DocumentsPanel`：`previewFile` 本地 ref；`watch(active)` 为 false 时清空

- [ ] **Step 1: DocumentList 基于 DocumentColumn**

改动要点：
- props 去掉强制 `origin` / 或 `origin?: ...`
- `listDocuments` 不传 origin
- 模板标签：

```vue
<span :class="['tag', row.origin === 'export' ? 'export' : 'upload']">
  {{ row.origin === 'export' ? '导出' : '上传' }}
</span>
```

- 行 `@click="emit('select', row)"`
- `showIndex`：`row.origin === 'upload'`

- [ ] **Step 2: DocumentsPanel**

```vue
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
    <header class="head">...</header>
    <div class="body">
      <DocumentList :active="active" @select="onSelect" />
      <FilePreviewPanel :file="previewFile" />
    </div>
  </section>
</template>
```

Grid：`1fr 1fr` 或 `minmax(280px, 1fr) minmax(320px, 1.1fr)`；`<900px` 上下堆叠。

- [ ] **Step 3: 手工走查筛选、分页、预览、离开清空**

---

## Spec coverage（自检）

| 规格项 | Task |
|--------|------|
| 右栏叠放 + 左上角可折叠菜单 | 4 |
| 双击进预览 | 5（+4 openPreview） |
| 预览能力表 | 2+3 |
| 导出去 Bearer | 1 |
| 文档中心混排 + 右预览 | 6 |
| 共用组件不共享运行时 | 3+4+6 |
| 废弃 Drawer | 4 |
| 离开文档中心清空 | 6 |

## Placeholder scan

无 TBD；Office 公网可达性依赖部署环境，验收已在规格注明。

---

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-12-10-chat-file-preview.md`.

**Two execution options:**

1. **Subagent-Driven（推荐）** — 每任务新开子代理，任务间审查  
2. **Inline Execution** — 本会话按 executing-plans 连续做，设检查点  

选哪个？
