# Chat Parallel Runs + Page Path Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 多会话可并行跑任务；侧栏显示进行中/待确认/失败标记并分组置顶；选中「当前页」时预览与气泡展示菜单路径（无则退化为标题）。

**Architecture:** 前端 `thread-runs` 模块维护按 `threadId` 的运行态；`App.vue` 发送/SSE/`pollRun` 一律绑定发送时的 `threadId`（禁止再用只写「当前会话」的 `patchMessages`）；侧栏消费 `runStatusById` 做标记与排序；page-agent 采集 `menuPath`，Composer/UserMessage 展示路径文案。

**Tech Stack:** Vue 3 + TypeScript + Element Plus + Vitest；仓库 `E:\python_project\oa-agent-chat`。

**Spec:** `docs/superpowers/specs/2026-12-10-chat-parallel-runs-and-page-path-design.md`

## Global Constraints

- 方案 A：不改后端 `listThreads` run 状态字段；刷新丢客户端标记可接受。
- 同一会话内禁止并发双发；多会话可并行。
- 切会话 / 新建会话不得 abort 其他会话 run。
- 删除会话必须 abort 并清理该会话 Registry。
- `waiting_confirm` 对应回复 `confirmation_pending` 与/或 Agent `waiting_input` / `waiting_approval`。
- 菜单路径缺失时退化为页面标题；不阻断发送。
- 提交信息用中文、类型前缀（`feat:` / `fix:` / `test:`）；用户未要求则本计划中的 Commit 步骤先准备好 diff，**等用户明确要求再 commit**（本仓库用户规则优先）。
- 测试命令：`npm test`（vitest）；按文件：`npx vitest run <path>`。

---

## File Structure

| 文件 | 职责 |
|------|------|
| `src/chat/thread-runs.ts` | Registry：状态读写、排序、由 reply/run 推导状态 |
| `src/chat/thread-runs.spec.ts` | 单元测试 |
| `src/chat/page-attach-label.ts` | `formatPageAttachLabel(menuPath?, title?)` |
| `src/chat/page-attach-label.spec.ts` | 标签文案测试 |
| `src/chat/App.vue` | 并行发送、按 thread 补丁消息、导航解锁、接 Registry / 页面预览 |
| `src/chat/components/ConversationSidebar.vue` | 标记 UI + 排序 |
| `src/chat/components/AppLayout.vue` / `ChatPanel.vue` / `Composer.vue` | 透传 `runStatusById`、页面路径预览 props |
| `src/chat/components/UserMessage.vue` | 气泡展示路径/标题 |
| `src/chat/types.ts` | `ChatMessage.pageAttachLabel?` |
| `src/page-agent/types.ts` | `PageInfo.menuPath?` |
| `src/page-agent/extract/MenuPathExtractor.ts` | 从 DOM 解析菜单路径 |
| `src/page-agent/extract/MenuPathExtractor.spec.ts` | fixture 测试 |
| `src/page-agent/snapshot/SnapshotBuilder.ts` | 写入 `menuPath` |
| `src/chat/page-snapshot-md.ts` + `.spec.ts` | Markdown 输出菜单路径 |

---

### Task 1: `thread-runs` 模块（状态 + 排序）

**Files:**
- Create: `src/chat/thread-runs.ts`
- Create: `src/chat/thread-runs.spec.ts`

**Interfaces:**
- Produces:
  - `export type ThreadRunStatus = 'running' | 'waiting_confirm' | 'failed'`
  - `export function statusRank(status: ThreadRunStatus | undefined): number` — `running=0`, `waiting_confirm|failed=1`, 其他=`2`
  - `export function sortConversationsByRunStatus<T extends { id: string }>(items: T[], statusById: Record<string, ThreadRunStatus | undefined>): T[]` — 稳定排序：rank 升序，同 rank 保持原相对顺序
  - `export function deriveThreadRunStatus(input: { streaming?: boolean; sending?: boolean; replyType?: string | null; agentStatus?: string | null }): ThreadRunStatus | undefined` — 规则见下

**derive 规则（实现必须一致）：**
1. `sending === true` 或 `streaming === true` → `running`
2. `replyType === 'confirmation_pending'` 或 `agentStatus` ∈ `{waiting_input, waiting_approval}` → `waiting_confirm`
3. `replyType === 'error'` 或 `agentStatus === 'failed'` → `failed`
4. 否则 → `undefined`（成功/空闲不展示）

- [ ] **Step 1: Write failing tests**

```ts
import { describe, expect, it } from 'vitest'
import {
  deriveThreadRunStatus,
  sortConversationsByRunStatus,
  statusRank,
} from './thread-runs'

describe('deriveThreadRunStatus', () => {
  it('streaming / sending => running', () => {
    expect(deriveThreadRunStatus({ streaming: true })).toBe('running')
    expect(deriveThreadRunStatus({ sending: true })).toBe('running')
  })
  it('confirmation / waiting => waiting_confirm', () => {
    expect(deriveThreadRunStatus({ replyType: 'confirmation_pending' })).toBe('waiting_confirm')
    expect(deriveThreadRunStatus({ agentStatus: 'waiting_approval' })).toBe('waiting_confirm')
    expect(deriveThreadRunStatus({ agentStatus: 'waiting_input' })).toBe('waiting_confirm')
  })
  it('error / failed => failed', () => {
    expect(deriveThreadRunStatus({ replyType: 'error' })).toBe('failed')
    expect(deriveThreadRunStatus({ agentStatus: 'failed' })).toBe('failed')
  })
  it('streaming wins over waiting', () => {
    expect(
      deriveThreadRunStatus({
        streaming: true,
        replyType: 'confirmation_pending',
      }),
    ).toBe('running')
  })
  it('idle => undefined', () => {
    expect(deriveThreadRunStatus({ replyType: 'markdown' })).toBeUndefined()
  })
})

describe('sortConversationsByRunStatus', () => {
  it('running first, then confirm/failed, then others; stable within group', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }]
    const status = {
      b: 'failed' as const,
      c: 'running' as const,
      d: 'waiting_confirm' as const,
      e: 'running' as const,
    }
    const sorted = sortConversationsByRunStatus(items, status)
    expect(sorted.map((x) => x.id)).toEqual(['c', 'e', 'b', 'd', 'a'])
  })
})

describe('statusRank', () => {
  it('orders ranks', () => {
    expect(statusRank('running')).toBeLessThan(statusRank('failed'))
    expect(statusRank('waiting_confirm')).toBe(statusRank('failed'))
    expect(statusRank(undefined)).toBeGreaterThan(statusRank('failed'))
  })
})
```

- [ ] **Step 2: Run tests — expect FAIL**

Run: `npx vitest run src/chat/thread-runs.spec.ts`  
Expected: FAIL（模块不存在）

- [ ] **Step 3: Implement `thread-runs.ts`**

实现上述导出函数；`sortConversationsByRunStatus` 使用 Schwartzian / `(index, rank)` 保证稳定排序。

- [ ] **Step 4: Run tests — expect PASS**

Run: `npx vitest run src/chat/thread-runs.spec.ts`  
Expected: PASS

- [ ] **Step 5: Commit（仅当用户要求时）**

```bash
git add src/chat/thread-runs.ts src/chat/thread-runs.spec.ts
git commit -m "$(cat <<'EOF'
feat: 新增会话运行态推导与侧栏排序工具

EOF
)"
```

---

### Task 2: 页面附带文案 `formatPageAttachLabel`

**Files:**
- Create: `src/chat/page-attach-label.ts`
- Create: `src/chat/page-attach-label.spec.ts`

**Interfaces:**
- Produces: `export function formatPageAttachLabel(menuPath?: string[] | null, title?: string | null): string`
  - `menuPath` 过滤空段后 `join(' / ')`；若结果非空用它
  - 否则用 `title?.trim()`；再空则返回 `当前 OA 页面`

- [ ] **Step 1: Write failing tests**

```ts
import { describe, expect, it } from 'vitest'
import { formatPageAttachLabel } from './page-attach-label'

describe('formatPageAttachLabel', () => {
  it('joins menu path', () => {
    expect(formatPageAttachLabel(['合同管理', '合同列表'], '忽略')).toBe('合同管理 / 合同列表')
  })
  it('falls back to title', () => {
    expect(formatPageAttachLabel([], '报销单')).toBe('报销单')
    expect(formatPageAttachLabel(undefined, '报销单')).toBe('报销单')
  })
  it('falls back to default', () => {
    expect(formatPageAttachLabel([], '  ')).toBe('当前 OA 页面')
  })
})
```

- [ ] **Step 2: Run — expect FAIL**

Run: `npx vitest run src/chat/page-attach-label.spec.ts`

- [ ] **Step 3: Implement + PASS**

- [ ] **Step 4: Commit（用户要求时）** `feat: 新增当前页附带文案格式化`

---

### Task 3: page-agent 采集 `menuPath`

**Files:**
- Modify: `src/page-agent/types.ts` — `PageInfo` 增加 `menuPath?: string[]`
- Create: `src/page-agent/extract/MenuPathExtractor.ts`
- Create: `src/page-agent/extract/MenuPathExtractor.spec.ts`
- Modify: `src/page-agent/snapshot/SnapshotBuilder.ts` — 构建 `page` 时写入 `menuPath`
- Modify: `src/chat/page-snapshot-md.ts` — 有路径时输出 `- 菜单路径: A / B`
- Modify: `src/chat/page-snapshot-md.spec.ts` — 断言路径行

**Interfaces:**
- Produces: `export function extractMenuPath(doc: Document): string[]`
- 启发式（按顺序，取到非空即返回）：
  1. `[data-oa-menu-path]` 的 `data-oa-menu-path`（`/` 或 `>` 分隔）
  2. 常见面包屑：`.breadcrumb a, .breadcrumb span, .layui-breadcrumb a, nav[aria-label="面包屑"] a` 等可见文本
  3. 过滤「首页」「Home」以及纯空白；去重保序
- `SnapshotBuilder`：在组装 `page` 对象后 `const menuPath = extractMenuPath(hostDoc)`；若 `menuPath.length` 则挂上（优先宿主顶层文档，面包屑通常在外壳）

- [ ] **Step 1: Write MenuPathExtractor failing tests**（jsdom fixture）

```ts
import { describe, expect, it } from 'vitest'
import { extractMenuPath } from './MenuPathExtractor'

describe('extractMenuPath', () => {
  it('reads data-oa-menu-path', () => {
    document.body.innerHTML = `<div data-oa-menu-path="合同管理/合同列表"></div>`
    expect(extractMenuPath(document)).toEqual(['合同管理', '合同列表'])
  })
  it('reads breadcrumb links', () => {
    document.body.innerHTML = `
      <div class="breadcrumb">
        <a>首页</a><a>行政管理</a><span>报销管理</span>
      </div>`
    expect(extractMenuPath(document)).toEqual(['行政管理', '报销管理'])
  })
  it('returns empty when missing', () => {
    document.body.innerHTML = `<div>no crumb</div>`
    expect(extractMenuPath(document)).toEqual([])
  })
})
```

- [ ] **Step 2: Implement extractor + wire SnapshotBuilder + markdown line**

Markdown 在标题行后增加：

```ts
if (snapshot.page?.menuPath?.length) {
  lines.push(`- 菜单路径: ${snapshot.page.menuPath.join(' / ')}`)
}
```

- [ ] **Step 3: Run**

Run: `npx vitest run src/page-agent/extract/MenuPathExtractor.spec.ts src/chat/page-snapshot-md.spec.ts`  
Expected: PASS

- [ ] **Step 4: Commit（用户要求时）** `feat: 页面快照支持菜单路径`

---

### Task 4: Composer / UserMessage 展示路径

**Files:**
- Modify: `src/chat/types.ts` — `ChatMessage` 增加可选 `pageAttachLabel?: string`
- Modify: `src/chat/components/Composer.vue` — props `pageAttachLabel?: string`；预览文案改为 `将附带：{{ pageAttachLabel || '当前 OA 页面' }}`
- Modify: `src/chat/components/ChatPanel.vue` / `AppLayout.vue` — 透传 `pageAttachLabel`
- Modify: `src/chat/components/UserMessage.vue` — `pageAttached` 时显示 `已附带页面` + 若有 `message.pageAttachLabel` 则副文案展示该 label
- Modify: `src/chat/api.ts` `mapThreadMessages` — 历史消息暂无 label 时可省略（仅新发送带 label）；不必强行解析 Markdown 回填

**Interfaces:**
- Consumes: `formatPageAttachLabel`
- Props chain: `App` → `AppLayout` → `ChatPanel` → `Composer`：`pageAttachLabel`

- [ ] **Step 1: Update Composer template**

```vue
<p v-if="pendingPageAttach" class="page-attach-status">
  将附带：{{ pageAttachLabel || '当前 OA 页面' }}
  <button type="button" class="cancel-page" @click="emit('toggle-page-attach')">取消</button>
</p>
```

- [ ] **Step 2: Update UserMessage**

```vue
<div v-if="message.pageAttached" class="page-tag">
  <span>已附带页面</span>
  <span v-if="message.pageAttachLabel" class="page-tag-path">{{ message.pageAttachLabel }}</span>
</div>
```

为 `.page-tag-path` 增加次要样式（较小字号/次要色），不改整体气泡布局。

- [ ] **Step 3: Manual sanity** — `npm run build` 或至少 `npx vue-tsc --noEmit` 无类型错误（本任务未接 App 预览逻辑前，`pageAttachLabel` 可先传空字符串）。

- [ ] **Step 4: Commit（用户要求时）** `feat: 当前页附带展示菜单路径文案`

---

### Task 5: 侧栏运行态标记 + 排序

**Files:**
- Modify: `src/chat/components/ConversationSidebar.vue`
- Modify: `src/chat/components/AppLayout.vue` — 透传 `runStatusById`

**Interfaces:**
- Consumes: `sortConversationsByRunStatus`, `ThreadRunStatus`
- Props: `runStatusById: Record<string, ThreadRunStatus | undefined>`

- [ ] **Step 1: Replace `filtered` computed**

```ts
import { Loading, WarningFilled, CircleCloseFilled } from '@element-plus/icons-vue'
import { sortConversationsByRunStatus, type ThreadRunStatus } from '../thread-runs'

const props = defineProps<{
  // ...existing
  runStatusById?: Record<string, ThreadRunStatus | undefined>
}>()

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  const base = !q
    ? props.conversations
    : props.conversations.filter((c) =>
        threadDisplayTitle(c.title).toLowerCase().includes(q),
      )
  return sortConversationsByRunStatus(base, props.runStatusById ?? {})
})

function runStatus(id: string): ThreadRunStatus | undefined {
  return props.runStatusById?.[id]
}
```

- [ ] **Step 2: Template — title 旁状态图标**

在 `.conv-title` 旁插入：

```vue
<span
  v-if="runStatus(c.id) === 'running'"
  class="run-badge run-running"
  title="任务进行中"
  aria-label="任务进行中"
>
  <el-icon class="is-loading" :size="14"><Loading /></el-icon>
</span>
<span
  v-else-if="runStatus(c.id) === 'waiting_confirm'"
  class="run-badge run-confirm"
  title="等待确认"
  aria-label="等待确认"
>
  <el-icon :size="14"><WarningFilled /></el-icon>
</span>
<span
  v-else-if="runStatus(c.id) === 'failed'"
  class="run-badge run-failed"
  title="任务失败"
  aria-label="任务失败"
>
  <el-icon :size="14"><CircleCloseFilled /></el-icon>
</span>
```

CSS 要求：
- `.run-running`：主题色 + `box-shadow` 脉冲动画（`@keyframes run-pulse`）
- `.run-confirm`：琥珀色（如 `#F79009`）
- `.run-failed`：红色（如 `#F04438`）
- 仅 `running` 使用动画

- [ ] **Step 3: AppLayout 增加 prop 并传给 Sidebar**（App 先传 `{}` 也可，下一任务接真数据）

- [ ] **Step 4: Commit（用户要求时）** `feat: 侧栏会话运行态标记与置顶排序`

---

### Task 6: App.vue 多会话并行（核心）

**Files:**
- Modify: `src/chat/App.vue`（重点）

**Interfaces:**
- Consumes: `deriveThreadRunStatus`, `formatPageAttachLabel`, `requestPageSnapshot`
- Produces to UI:
  - `runStatusById`（`computed`）
  - `pageAttachLabel`（预览用 `ref`）
  - `sending` → 变为「当前会话是否 sending」的 computed

**关键缺陷（必须修）：** 现有 `patchMessages` 只改 `activeConversationId`。并行 SSE 时若用户已切走，`onDelta` 会写错会话。

- [ ] **Step 1: 增加按 thread 写消息**

```ts
function patchMessagesForThread(threadKey: string, mutator: (list: ChatMessage[]) => void) {
  const c = conversations.value.find((x) => x.id === threadKey)
  if (!c) return
  const list = [...c.messages]
  mutator(list)
  c.messages = list
  c.updatedAt = Date.now()
  if (list.length && !(c.title ?? '').trim()) {
    const firstUser = list.find((m) => m.role === 'user')
    if (firstUser) c.title = firstUser.text.slice(0, 24) || null
  }
}
```

保留 `patchMessages` 作为对当前会话的薄封装：`patchMessagesForThread(activeConversationId.value, mutator)`。

- [ ] **Step 2: 运行态表**

```ts
import { deriveThreadRunStatus, type ThreadRunStatus } from './thread-runs'

/** threadId -> 本会话是否处于发送/流式管道中 */
const sendingThreadIds = ref<Record<string, boolean>>({})
const abortByThread = new Map<string, AbortController>()
/** threadId -> LiveAgentAdapter（或复用单一 adapter 但仅当 active===thread 时刷 currentTask） */
```

`sending` 改为：

```ts
const sending = computed(() => !!sendingThreadIds.value[activeConversationId.value])
```

所有原 `sending.value = true/false` 改为更新 `sendingThreadIds` 对应 `threadId`。  
Composer 继续用 `sending`（当前会话）。

`runStatusById` computed：对每个 conversation，取最后一条 assistant 消息 + `sendingThreadIds`，调用 `deriveThreadRunStatus`。

- [ ] **Step 3: 解锁导航**

`newChat` / `selectConversation`：**删除** `if (sending.value) return`。

`selectConversation`：
- **不要** `abort` 其他会话
- `liveAdapter.dispose()` 仅清理**视图**；后台 poll/SSE 继续。推荐：为每个进行中 thread 保留 adapter，或 poll 时若 `activeConversationId === ownerThread` 才 `syncFromRun` / 写 `currentTask`
- 切走时把该会话 `lastRunId` 存在 `lastRunIdByThread` Map，切回时恢复 `lastRunId` / `currentTask` 视图

最小可行实现（推荐写进代码注释）：
1. `send` 开头 `const ownerThread = activeConversationId.value`（ensureActiveThread 之后）
2. SSE 回调一律 `patchMessagesForThread(ownerThread, ...)`
3. `abortByThread.set(ownerThread, ctrl)`；`stop()` 只 abort `activeConversationId`
4. `pollRun(msg, ownerThread, startedAt)`；同步进度时仅当 `activeConversationId === ownerThread` 更新 `currentTask`
5. 结束时根据最终 `reply`/`failed` 更新消息；`sendingThreadIds[ownerThread]=false`；Registry 由 computed 推导即可，不必双写
6. `removeConversation`：`abortByThread.get(id)?.abort()`；删 `sendingThreadIds[id]`

- [ ] **Step 4: 页面预览 label**

```ts
const pageAttachLabel = ref('')

async function togglePageAttach() {
  // 现有 available 检查...
  const next = !pendingPageAttach.value
  pendingPageAttach.value = next
  if (!next) {
    pageAttachLabel.value = ''
    return
  }
  try {
    const snapshot = await requestPageSnapshot()
    pageAttachLabel.value = formatPageAttachLabel(snapshot.page?.menuPath, snapshot.page?.title)
  } catch {
    pageAttachLabel.value = '当前 OA 页面'
  }
}
```

`send` 成功附带时给用户消息写入 `pageAttachLabel: formatPageAttachLabel(...)`（用发送时 snapshot 的路径/标题，避免再依赖预览 ref）。

- [ ] **Step 5: 接线 props**

`AppLayout`：`:run-status-by-id="runStatusById"`、`:page-attach-label="pageAttachLabel"`。

- [ ] **Step 6: 验证**

Run: `npx vitest run`  
Run: `npx vue-tsc --noEmit`  
Expected: 全绿；手动：A 发送中可新建 B 并发送，侧栏两条 `running` 置顶；A 失败出红标；选中当前页显示路径或标题。

- [ ] **Step 7: Commit（用户要求时）** `feat: 支持多会话并行任务与当前页路径预览`

---

### Task 7: 回归与收尾自检

**Files:** 无新文件；核对改动面

- [ ] **Step 1: 对照 spec 验收清单**

1. 进行中可切换/新建；多会话并行  
2. 侧栏三种标记；进行中有动效  
3. 排序：running → confirm/failed → 其他  
4. 预览 + 气泡路径/标题  
5. 无后端 thread run 字段  

- [ ] **Step 2: 跑全量测试与类型检查**

```bash
npm test
npx vue-tsc --noEmit
```

Expected: PASS

- [ ] **Step 3: 若用户要求提交** — 将本功能相关文件整理为一个中文 commit（或按 Task 分次）；spec/plan 文档一并纳入或单独 `docs:` commit。

---

## Self-Review (plan vs spec)

| Spec 要求 | Task |
|-----------|------|
| 多会话并行、去掉 sending 导航锁 | Task 6 |
| 按 thread 写回消息（防串写） | Task 6 Step 1–3 |
| RunRegistry / 状态推导 | Task 1 + Task 6 computed |
| 侧栏动效/待确认/失败标记 | Task 5 |
| 排序置顶 | Task 1 + Task 5 |
| menuPath 采集 | Task 3 |
| 预览+气泡展示、标题回退 | Task 2 + Task 4 + Task 6 |
| 删除会话清理 | Task 6 Step 3.6 |
| 刷新丢状态可接受 | 无后端任务（符合非目标） |

无 TBD；类型名 `ThreadRunStatus` / `formatPageAttachLabel` / `patchMessagesForThread` 前后一致。
