# Sidebar Stability + Documents Center Dual Column Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 历史会话悬停不再抖动（左状态槽 + 右操作槽固定占位）；文档中心改为左「导出的」/右「我上传的」双栏，每栏独立文件名与时间筛选，并触底分页加载。

**Architecture:** 后端 `GET /v1/chat/documents` 增加 `q`、`created_from`；前端抽出时间预设纯函数与可复用 `DocumentColumn`；侧栏改 DOM 栅格与 CSS，去掉悬停位移与 `display` 切换。

**Tech Stack:** Vue 3 + TypeScript + Element Plus + Vitest（`oa-agent-chat`）；FastAPI + SQLAlchemy + pytest（`oa-langGraph`）。

**Spec:** `docs/superpowers/specs/2026-12-10-sidebar-docs-center-design.md`

## Global Constraints

- 历史会话：状态图标在左侧固定槽；操作按钮右侧固定槽，默认透明；禁止悬停 `translateX`；禁止操作区 `display:none` 切换。
- 文档中心：去掉全部/上传/导出单选；固定左导出、右上传；每栏独立筛选与分页。
- 时间预设：`全部` | `今天` | `近7天` | `近30天`；默认全部；列表排序仍为最新优先。
- 筛选走服务端（`q` + `created_from`），不在前端对全量列表过滤。
- 触底加载距底约 72px；`page_size=20`；文件名搜索约 300ms 防抖。
- 窄屏约 `<900px` 上下堆叠（上导出、下上传）。
- 提交信息用中文、类型前缀；**用户未明确要求则不要 commit**（准备好 diff 即可）。
- 测试：`oa-agent-chat` 用 `npx vitest run <path>`；`oa-langGraph` 用 `pytest backend/tests/<file> -q`（在 backend venv 下）。

---

## File Structure

| 文件 | 职责 |
|------|------|
| `oa-langGraph/backend/oa_agent/chat/document_filters.py` | 解析/规范化 `q`、`created_from` |
| `oa-langGraph/backend/tests/test_document_filters.py` | 过滤器单测 |
| `oa-langGraph/backend/oa_agent/chat/router.py` | `list_documents` 接入新参数 |
| `oa-agent-chat/src/chat/document-time-preset.ts` | 时间预设 → `created_from` ISO |
| `oa-agent-chat/src/chat/document-time-preset.spec.ts` | 预设单测 |
| `oa-agent-chat/src/chat/api.ts` | `listDocuments` 透传 `q` / `created_from` |
| `oa-agent-chat/src/chat/components/DocumentColumn.vue` | 单栏：筛选 + 列表 + 触底加载 |
| `oa-agent-chat/src/chat/components/DocumentsPanel.vue` | 双栏布局壳 |
| `oa-agent-chat/src/chat/components/ConversationSidebar.vue` | 固定槽位布局与悬停样式 |

---

### Task 1: 后端 documents 查询过滤

**Files:**
- Create: `E:/python_project/oa-langGraph/backend/oa_agent/chat/document_filters.py`
- Create: `E:/python_project/oa-langGraph/backend/tests/test_document_filters.py`
- Modify: `E:/python_project/oa-langGraph/backend/oa_agent/chat/router.py`（`list_documents`）

**Interfaces:**
- Produces:
  - `normalize_document_q(q: str | None) -> str | None` — strip；空串 → `None`；过长截到 100 字符
  - `parse_document_created_from(raw: str | None) -> datetime | None` — 空 → `None`；合法 ISO（可带 `Z`）→ aware/naive UTC datetime；非法 → `None`（调用方当作未传，不 400）
- Consumes: 现有 `ExportFile`、`list_documents` 条件拼装

- [ ] **Step 1: Write failing tests**

```python
# backend/tests/test_document_filters.py
from datetime import datetime, timezone

from oa_agent.chat.document_filters import normalize_document_q, parse_document_created_from


def test_normalize_document_q():
    assert normalize_document_q(None) is None
    assert normalize_document_q("  ") is None
    assert normalize_document_q(" 报税 ") == "报税"
    assert len(normalize_document_q("x" * 200) or "") == 100


def test_parse_document_created_from():
    assert parse_document_created_from(None) is None
    assert parse_document_created_from("") is None
    assert parse_document_created_from("not-a-date") is None
    dt = parse_document_created_from("2026-12-10T00:00:00.000Z")
    assert dt is not None
    assert dt.year == 2026 and dt.month == 12 and dt.day == 10
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pytest backend/tests/test_document_filters.py -q`  
Expected: FAIL（模块不存在）

- [ ] **Step 3: Implement helpers**

```python
# backend/oa_agent/chat/document_filters.py
from __future__ import annotations

from datetime import datetime

_Q_MAX = 100


def normalize_document_q(q: str | None) -> str | None:
    if q is None:
        return None
    s = q.strip()
    if not s:
        return None
    return s[:_Q_MAX]


def parse_document_created_from(raw: str | None) -> datetime | None:
    if raw is None:
        return None
    s = raw.strip()
    if not s:
        return None
    try:
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        return datetime.fromisoformat(s)
    except ValueError:
        return None
```

- [ ] **Step 4: Wire into `list_documents`**

在 `router.py` 的 `list_documents` 增加参数并拼条件（保持现有 origin 逻辑）：

```python
from oa_agent.chat.document_filters import normalize_document_q, parse_document_created_from

@router.get("/documents")
def list_documents(
    request: Request,
    auth: ChatAuth = Depends(chat_auth),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    origin: Literal["upload", "export"] | None = None,
    q: str | None = Query(None),
    created_from: str | None = Query(None),
):
    ...
    q_norm = normalize_document_q(q)
    if q_norm:
        cond.append(F.filename.like(f"%{q_norm}%"))
    since = parse_document_created_from(created_from)
    if since is not None:
        cond.append(F.created_at >= since)
    # 其余 count / select 不变
```

注意：`like` 中若 `q_norm` 含 `%`/`_`，当前阶段按字面拼接即可（与站内其它模糊搜一致即可）；不要引入复杂 escape，除非仓库已有统一工具。

- [ ] **Step 5: Re-run tests**

Run: `pytest backend/tests/test_document_filters.py -q`  
Expected: PASS

- [ ] **Step 6: Commit（仅当用户要求）**

```bash
# oa-langGraph
git add backend/oa_agent/chat/document_filters.py backend/tests/test_document_filters.py backend/oa_agent/chat/router.py
git commit -m "feat: 文档列表支持文件名与时间筛选"
```

---

### Task 2: 前端时间预设 + `listDocuments` 参数

**Files:**
- Create: `E:/python_project/oa-agent-chat/src/chat/document-time-preset.ts`
- Create: `E:/python_project/oa-agent-chat/src/chat/document-time-preset.spec.ts`
- Modify: `E:/python_project/oa-agent-chat/src/chat/api.ts`（`listDocuments`）

**Interfaces:**
- Produces:
  - `export type DocumentTimePreset = 'all' | 'today' | '7d' | '30d'`
  - `export function createdFromForPreset(preset: DocumentTimePreset, now?: Date): string | undefined` — `all` → `undefined`；其它返回本地日界 00:00:00.000 的 ISO 字符串（`today`=当天；`7d`=含今天共 7 天起点；`30d` 同理）
- Consumes: 无
- Updates `listDocuments(page, pageSize, origin?, opts?: { q?: string; createdFrom?: string })`

- [ ] **Step 1: Write failing tests**

```ts
import { describe, expect, it } from 'vitest'
import { createdFromForPreset } from './document-time-preset'

describe('createdFromForPreset', () => {
  const now = new Date(2026, 11, 10, 15, 30, 0) // local Dec 10 2026

  it('all → undefined', () => {
    expect(createdFromForPreset('all', now)).toBeUndefined()
  })

  it('today → local midnight', () => {
    const iso = createdFromForPreset('today', now)!
    const d = new Date(iso)
    expect(d.getFullYear()).toBe(2026)
    expect(d.getMonth()).toBe(11)
    expect(d.getDate()).toBe(10)
    expect(d.getHours()).toBe(0)
    expect(d.getMinutes()).toBe(0)
  })

  it('7d → 6 days before today at midnight', () => {
    const iso = createdFromForPreset('7d', now)!
    const d = new Date(iso)
    expect(d.getFullYear()).toBe(2026)
    expect(d.getMonth()).toBe(11)
    expect(d.getDate()).toBe(4)
    expect(d.getHours()).toBe(0)
  })

  it('30d → 29 days before today at midnight', () => {
    const iso = createdFromForPreset('30d', now)!
    const d = new Date(iso)
    expect(d.getDate()).toBe(11) // Nov 11
    expect(d.getMonth()).toBe(10)
  })
})
```

- [ ] **Step 2: Run to verify fail**

Run: `npx vitest run src/chat/document-time-preset.spec.ts`  
Expected: FAIL

- [ ] **Step 3: Implement preset helper**

```ts
export type DocumentTimePreset = 'all' | 'today' | '7d' | '30d'

export function createdFromForPreset(
  preset: DocumentTimePreset,
  now: Date = new Date(),
): string | undefined {
  if (preset === 'all') return undefined
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (preset === '7d') start.setDate(start.getDate() - 6)
  if (preset === '30d') start.setDate(start.getDate() - 29)
  return start.toISOString()
}
```

- [ ] **Step 4: Extend `listDocuments`**

```ts
export function listDocuments(
  page = 1,
  pageSize = 20,
  origin?: 'upload' | 'export',
  opts?: { q?: string; createdFrom?: string },
): Promise<ChatDocumentsResponse> {
  const q = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
  if (origin) q.set('origin', origin)
  const name = opts?.q?.trim()
  if (name) q.set('q', name)
  if (opts?.createdFrom) q.set('created_from', opts.createdFrom)
  return request('GET', `/v1/chat/documents?${q}`, undefined, auth())
}
```

- [ ] **Step 5: Run tests**

Run: `npx vitest run src/chat/document-time-preset.spec.ts`  
Expected: PASS

- [ ] **Step 6: Commit（仅当用户要求）**

```bash
git add src/chat/document-time-preset.ts src/chat/document-time-preset.spec.ts src/chat/api.ts
git commit -m "feat: 文档时间预设与 listDocuments 筛选参数"
```

---

### Task 3: `DocumentColumn` + 重写 `DocumentsPanel`

**Files:**
- Create: `E:/python_project/oa-agent-chat/src/chat/components/DocumentColumn.vue`
- Modify: `E:/python_project/oa-agent-chat/src/chat/components/DocumentsPanel.vue`

**Interfaces:**
- Consumes:
  - `listDocuments(page, 20, origin, { q, createdFrom })`
  - `createdFromForPreset` / `DocumentTimePreset`
  - `downloadDocumentFile`
- Produces: `DocumentColumn` props `{ origin: 'export' | 'upload'; title: string; active: boolean }`

- [ ] **Step 1: Implement `DocumentColumn.vue`**

要点（完整实现于组件内）：

```ts
const page = ref(1)
const pageSize = 20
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

async function load(reset: boolean) {
  const seq = ++loadSeq
  if (reset) {
    page.value = 1
    loading.value = true
  } else {
    if (!hasMore.value || loadingMore.value || loading.value) return
    loadingMore.value = true
  }
  try {
    const createdFrom = createdFromForPreset(timePreset.value)
    const res = await listDocuments(page.value, pageSize, props.origin, {
      q: qApplied.value || undefined,
      createdFrom,
    })
    if (seq !== loadSeq) return
    total.value = res.total
    items.value = reset ? res.items : items.value.concat(res.items)
    if (!reset) page.value += 1
    else page.value = 2 // 下一页页码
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

watch(timePreset, () => void load(true))
watch(
  () => props.active,
  (v) => {
    if (v) void load(true)
  },
)
onMounted(() => {
  if (props.active) void load(true)
})

function onScroll(ev: Event) {
  const el = ev.target as HTMLElement | null
  if (!el) return
  const remain = el.scrollHeight - el.scrollTop - el.clientHeight
  if (remain <= 72) void load(false)
}
```

模板结构：

- 栏头：`{{ title }}` + `total`
- 搜索 input（`@input="onQInput"`）
- 时间快捷：四个 button / radio，绑定 `timePreset`
- 可滚动 `ul`：`@scroll.passive="onScroll"`；复用现有 item/下载/索引文案（上传栏显示 `indexLabel`，导出栏可不显示）
- 底：加载中 / 没有更多 / 空态

分页注意：首次 `load(true)` 用 `page=1`，成功后把「下一页」设为 2；`load(false)` 用当前 `page` 请求再 `page++`。避免重复页或跳页。更稳写法：用 `nextPage` ref，reset 时 `nextPage=1`，请求用 `nextPage`，成功后 `nextPage++`。

- [ ] **Step 2: Rewrite `DocumentsPanel.vue`**

```vue
<script setup lang="ts">
import DocumentColumn from './DocumentColumn.vue'
defineProps<{ active: boolean }>()
</script>

<template>
  <section class="docs">
    <header class="head">
      <div>
        <h2>文档中心</h2>
        <p>左侧为导出文件，右侧为上传附件；可按文件名与时间筛选</p>
      </div>
    </header>
    <div class="cols">
      <DocumentColumn :active="active" origin="export" title="导出的" />
      <DocumentColumn :active="active" origin="upload" title="我上传的" />
    </div>
  </section>
</template>
```

样式：

```css
.docs { flex:1; min-width:0; display:flex; flex-direction:column; height:100%; background:var(--ds-page); }
.head { padding:20px 24px 12px; border-bottom:1px solid var(--ds-line); }
.cols { flex:1; min-height:0; display:grid; grid-template-columns:1fr 1fr; gap:16px; padding:16px 24px 24px; }
@media (max-width: 900px) {
  .cols { grid-template-columns:1fr; }
}
```

栏内滚动：`DocumentColumn` 根节点 `height:100%; display:flex; flex-direction:column;`，列表区 `flex:1; overflow-y:auto`。

- [ ] **Step 3: Manual smoke（实现者自检清单）**

- 打开文档中心：左右同时有请求（origin 不同）
- 左搜文件名：仅左栏刷新
- 右切「近7天」：仅右栏刷新
- 滚到底：出现加载中并 append
- 窄屏堆叠顺序：导出在上

- [ ] **Step 4: Commit（仅当用户要求）**

```bash
git add src/chat/components/DocumentColumn.vue src/chat/components/DocumentsPanel.vue
git commit -m "feat: 文档中心左右分栏与触底分页"
```

---

### Task 4: 历史会话固定槽位（防抖动）

**Files:**
- Modify: `E:/python_project/oa-agent-chat/src/chat/components/ConversationSidebar.vue`

**Interfaces:**
- Consumes: 现有 `runStatus` / `attentionOf` 互斥分支（不改语义）
- Produces: 无新 API

- [ ] **Step 1: 调整模板行结构**

将每个 `.conv`（非重命名态）改为：

```vue
<span class="conv-status" aria-hidden="true">
  <!-- 现有互斥 badge，移到此处；无匹配时槽位仍存在 -->
  <span v-if="runStatus(c.id) === 'running'" class="run-badge run-running">...</span>
  <span v-else-if="..." class="run-badge ...">...</span>
  <!-- 其它分支同现逻辑 -->
</span>
<div class="conv-main">
  <div class="conv-title-row">
    <span class="conv-title">{{ threadDisplayTitle(c.title) }}</span>
  </div>
  <span v-if="c.lastChannel || c.updatedAt" class="conv-meta">...</span>
</div>
<div class="conv-acts">
  <!-- 重命名 / 删除按钮不变 -->
</div>
```

状态徽章从标题行右侧挪到左侧槽；`conv-title-row` 不再包 badge。

- [ ] **Step 2: 调整 CSS**

```css
.conv {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-height: 44px;
  padding: 8px 10px;
  border-radius: 10px;
  cursor: pointer;
  transition: background 0.18s;
}
.conv:hover {
  background: rgba(255, 255, 255, 0.14);
  /* 禁止 transform */
}
.conv-status {
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  margin-top: 1px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.conv-acts {
  display: inline-flex; /* 不再 display:none */
  gap: 2px;
  flex: 0 0 52px; /* 约两个 24px 按钮 */
  width: 52px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s;
}
.conv:hover .conv-acts,
.conv.active .conv-acts {
  opacity: 1;
  pointer-events: auto;
}
.conv-acts button:hover {
  background: rgba(255, 255, 255, 0.22);
  /* 去掉 transform: scale(...) 以免微抖 */
}
```

同步更新 `@media (prefers-reduced-motion: reduce)` 中对 `.conv:hover` transform 的规则（可保留无害）。

- [ ] **Step 3: 目测验收**

- 快速划过列表：标题不左右伸缩、行不横移
- 有/无状态图标：标题左缘对齐
- 未悬停看不到操作按钮；悬停可点重命名/删除
- 进行中/待确认等徽章仍显示在左侧

- [ ] **Step 4: Commit（仅当用户要求）**

```bash
git add src/chat/components/ConversationSidebar.vue
git commit -m "fix: 历史会话悬停固定槽位避免抖动"
```

---

## Spec coverage checklist

| Spec 要求 | Task |
|-----------|------|
| 左状态槽 + 右操作槽固定宽 | Task 4 |
| 去掉悬停 translateX / display 切换 | Task 4 |
| 双栏左导出右上传、去掉 radio | Task 3 |
| 每栏文件名 + 时间预设 | Task 3 + Task 2 |
| 触底分页 | Task 3 |
| 服务端 `q` / `created_from` | Task 1 + Task 2 |
| 窄屏堆叠 | Task 3 |
| 下载与权限不变 | Task 3（复用现 API） |
