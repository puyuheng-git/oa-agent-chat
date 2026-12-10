# Chat Attention Reminder + Export Hint + Composer Tooltips Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 去掉 Composer「附件/当前页」气泡；非当前会话完成/失败时侧栏与关窗悬浮钮双通道提醒，点进会话清除；导出未指定格式时靠 `EXPORT_HINT` 引导模型自动选或先问。

**Architecture:** 新建 `thread-attention.ts` 维护按 thread 的未读完成/失败；`oa-relay` + `embed.js` 增加独立的 `task-reminder` 通道（与待确认橙色角标并存）；侧栏消费 `attentionById`；`App.vue` 在 run 终态时 mark/pulse 并在 select 时 clear。导出仅改 `oa-langGraph` 的 `EXPORT_HINT` 文案并用源码断言测试锁住。

**Tech Stack:** Vue 3 + TypeScript + Element Plus + Vitest（`oa-agent-chat`）；Python + pytest（`oa-langGraph`）。

**Spec:** `docs/superpowers/specs/2026-12-10-chat-attention-export-composer-design.md`

## Global Constraints

- 关注提醒方案 **B**：待确认与完成/失败分 postMessage、分样式。
- 导出方案 **B**：只改提示词，不改 `normalize_format` / 不加服务端推断 / 不加格式确认卡。
- 侧边栏未读仅在 `activeConversationId !== ownerThread` 时写入；当前会话结束靠 task-reminder pulse 供关窗悬浮钮。
- 完成/失败未读仅内存态，不写 localStorage；刷新丢弃可接受。
- 聊天窗打开时悬浮钮不展示提醒（由 `embed.js` 的 `open` 判断，与现待确认一致）。
- Composer 只去掉「附件」「当前页」tooltip；发送/停止保留。
- 提交信息用中文、类型前缀（`feat:` / `fix:` / `test:` / `docs:`）；**用户未明确要求则不要 commit**（用户规则优先于本计划中的 Commit 步骤——准备好 diff 即可）。
- 测试：`oa-agent-chat` 用 `npx vitest run <path>`；`oa-langGraph` 用 `pytest backend/tests/<file> -q`（在 backend venv 环境下）。

---

## File Structure

| 文件 | 职责 |
|------|------|
| `oa-agent-chat/src/chat/thread-attention.ts` | 未读完成/失败 map：mark / clear / counts / sort boost |
| `oa-agent-chat/src/chat/thread-attention.spec.ts` | 单元测试 |
| `oa-agent-chat/src/chat/thread-runs.ts` | 扩展排序：纳入 attention 优先级 |
| `oa-agent-chat/src/chat/thread-runs.spec.ts` | 排序用例更新 |
| `oa-agent-chat/src/chat/oa-relay.ts` | `OA_MSG_TASK_REMINDER` + `notifyTaskReminder` |
| `oa-agent-chat/public/embed.js` | 双通道角标 UI + message 处理 |
| `oa-agent-chat/src/chat/App.vue` | mark/clear/pulse + watch 通知宿主 |
| `oa-agent-chat/src/chat/components/ConversationSidebar.vue` | 未读完成/失败 UI |
| `oa-agent-chat/src/chat/components/Composer.vue` | 去掉附件/当前页 tooltip |
| `oa-langGraph/.../oa_assistant.py` | 扩展 `EXPORT_HINT` |
| `oa-langGraph/backend/tests/test_export_hint_prompt.py` | 锁住 EXPORT_HINT 关键词 |

---

### Task 1: `thread-attention` 模块

**Files:**
- Create: `E:/python_project/oa-agent-chat/src/chat/thread-attention.ts`
- Create: `E:/python_project/oa-agent-chat/src/chat/thread-attention.spec.ts`

**Interfaces:**
- Produces:
  - `export type ThreadAttention = 'done' | 'failed'`
  - `export function markThreadAttention(map: Record<string, ThreadAttention>, threadId: string, kind: ThreadAttention, activeConversationId: string): Record<string, ThreadAttention>` — 若 `threadId === activeConversationId` 或 `!threadId` 则原样返回；否则写入/覆盖该 thread
  - `export function clearThreadAttention(map: Record<string, ThreadAttention>, threadId: string): Record<string, ThreadAttention>` — 去掉该 key，返回新对象
  - `export function countThreadAttentions(map: Record<string, ThreadAttention>): { doneCount: number; failedCount: number }`
  - `export function attentionRank(attention: ThreadAttention | undefined): number` — `failed=0`, `done=1`, `undefined=2`（数值越小越靠前；供与 run status 合并排序）

- [ ] **Step 1: Write failing tests**

```ts
import { describe, expect, it } from 'vitest'
import {
  attentionRank,
  clearThreadAttention,
  countThreadAttentions,
  markThreadAttention,
} from './thread-attention'

describe('markThreadAttention', () => {
  it('skips when thread is active', () => {
    const map = markThreadAttention({}, 't1', 'done', 't1')
    expect(map).toEqual({})
  })
  it('marks done / failed for inactive thread', () => {
    let map = markThreadAttention({}, 't1', 'done', 't2')
    expect(map).toEqual({ t1: 'done' })
    map = markThreadAttention(map, 't1', 'failed', 't2')
    expect(map).toEqual({ t1: 'failed' })
  })
  it('ignores empty threadId', () => {
    expect(markThreadAttention({}, '', 'done', 't2')).toEqual({})
  })
})

describe('clearThreadAttention', () => {
  it('removes one thread', () => {
    const map = clearThreadAttention({ t1: 'done', t2: 'failed' }, 't1')
    expect(map).toEqual({ t2: 'failed' })
  })
})

describe('countThreadAttentions', () => {
  it('counts done and failed', () => {
    expect(countThreadAttentions({ a: 'done', b: 'failed', c: 'done' })).toEqual({
      doneCount: 2,
      failedCount: 1,
    })
  })
})

describe('attentionRank', () => {
  it('failed before done before none', () => {
    expect(attentionRank('failed')).toBeLessThan(attentionRank('done'))
    expect(attentionRank('done')).toBeLessThan(attentionRank(undefined))
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/chat/thread-attention.spec.ts`  
Expected: FAIL（模块不存在）

- [ ] **Step 3: Minimal implementation**

```ts
export type ThreadAttention = 'done' | 'failed'

export function markThreadAttention(
  map: Record<string, ThreadAttention>,
  threadId: string,
  kind: ThreadAttention,
  activeConversationId: string,
): Record<string, ThreadAttention> {
  if (!threadId || threadId === activeConversationId) return map
  if (map[threadId] === kind) return map
  return { ...map, [threadId]: kind }
}

export function clearThreadAttention(
  map: Record<string, ThreadAttention>,
  threadId: string,
): Record<string, ThreadAttention> {
  if (!threadId || !(threadId in map)) return map
  const next = { ...map }
  delete next[threadId]
  return next
}

export function countThreadAttentions(map: Record<string, ThreadAttention>): {
  doneCount: number
  failedCount: number
} {
  let doneCount = 0
  let failedCount = 0
  for (const v of Object.values(map)) {
    if (v === 'done') doneCount += 1
    else if (v === 'failed') failedCount += 1
  }
  return { doneCount, failedCount }
}

export function attentionRank(attention: ThreadAttention | undefined): number {
  if (attention === 'failed') return 0
  if (attention === 'done') return 1
  return 2
}
```

- [ ] **Step 4: Run tests — expect PASS**

Run: `npx vitest run src/chat/thread-attention.spec.ts`

- [ ] **Step 5: Commit（仅当用户要求）**

```bash
git add src/chat/thread-attention.ts src/chat/thread-attention.spec.ts
git commit -m "feat: 新增会话完成/失败未读 attention 模块"
```

---

### Task 2: 排序纳入 attention

**Files:**
- Modify: `E:/python_project/oa-agent-chat/src/chat/thread-runs.ts`
- Modify: `E:/python_project/oa-agent-chat/src/chat/thread-runs.spec.ts`

**Interfaces:**
- Consumes: `attentionRank` / `ThreadAttention` from `./thread-attention`
- Produces: 更新后的
  - `statusRank`：`running=0`；`waiting_confirm|failed=1`；其它=`2`（保持）
  - `sortConversationsByRunStatus(items, statusById, attentionById?)` — 综合 rank：  
    1. 先 `statusRank(run)`  
    2. 若 run rank 为「其它」(2)，再用 `1 + attentionRank(attention)` 得到 `failed→1`, `done→2`, `none→3` 的相对序；若 run 已是 running/confirm/failed，attention 不再抬高（避免双重）  
    **更简且与规格一致的实现：** 计算  
    `effectiveRank = min( statusRank(run), attentionAsRank(attention) )` 其中  
    `attentionAsRank`: failed→1, done→2, none→99；  
    `statusRank`: running→0, waiting_confirm|failed→1, else→2。  
    这样：running 仍最前；待确认/失败(含未读失败)同档；未读完成次之；空闲最后。

- [ ] **Step 1: Update failing/extended tests**

在 `thread-runs.spec.ts` 增加：

```ts
import type { ThreadAttention } from './thread-attention'

it('attention_done after confirm/failed, before idle', () => {
  const items = [{ id: 'idle' }, { id: 'done' }, { id: 'run' }, { id: 'confirm' }]
  const status = {
    run: 'running' as const,
    confirm: 'waiting_confirm' as const,
  }
  const attention: Record<string, ThreadAttention> = { done: 'done' }
  const sorted = sortConversationsByRunStatus(items, status, attention)
  expect(sorted.map((x) => x.id)).toEqual(['run', 'confirm', 'done', 'idle'])
})

it('attention_failed ties with waiting_confirm group', () => {
  const items = [{ id: 'idle' }, { id: 'af' }, { id: 'confirm' }]
  const status = { confirm: 'waiting_confirm' as const }
  const attention: Record<string, ThreadAttention> = { af: 'failed' }
  const sorted = sortConversationsByRunStatus(items, status, attention)
  expect(sorted.map((x) => x.id)).toEqual(['af', 'confirm', 'idle'])
  // 同 rank 保持稳定：af 原在 confirm 前
})
```

- [ ] **Step 2: Run — expect FAIL**（第三参未支持）

Run: `npx vitest run src/chat/thread-runs.spec.ts`

- [ ] **Step 3: Implement**

```ts
import { attentionRank, type ThreadAttention } from './thread-attention'

export function statusRank(status: ThreadRunStatus | undefined): number {
  if (status === 'running') return 0
  if (status === 'waiting_confirm' || status === 'failed') return 1
  return 2
}

function combinedRank(
  status: ThreadRunStatus | undefined,
  attention: ThreadAttention | undefined,
): number {
  const byRun = statusRank(status)
  if (byRun < 2) return byRun
  // idle/成功无 run 标记时，用 attention：failed→1, done→2, none→3
  const ar = attentionRank(attention) // 0 failed, 1 done, 2 none
  return ar + 1
}

export function sortConversationsByRunStatus<T extends { id: string }>(
  items: T[],
  statusById: Record<string, ThreadRunStatus | undefined>,
  attentionById: Record<string, ThreadAttention> = {},
): T[] {
  const decorated = items.map((item, index) => ({
    item,
    index,
    rank: combinedRank(statusById[item.id], attentionById[item.id]),
  }))
  decorated.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank
    return a.index - b.index
  })
  return decorated.map((d) => d.item)
}
```

- [ ] **Step 4: Run — expect PASS**（含原有用例；原用例不传第三参行为不变）

- [ ] **Step 5: Commit（仅当用户要求）**

```bash
git add src/chat/thread-runs.ts src/chat/thread-runs.spec.ts
git commit -m "feat: 会话排序纳入完成/失败未读优先级"
```

---

### Task 3: `oa-relay` 增加 task-reminder

**Files:**
- Modify: `E:/python_project/oa-agent-chat/src/chat/oa-relay.ts`
- Create（若尚无 relay 测试则跳过单测，改由 App 手工/集成验证）: 可选不测 postMessage

**Interfaces:**
- Produces:
  - `export const OA_MSG_TASK_REMINDER = 'oa-agent-chat:task-reminder'`
  - `export function notifyTaskReminder(doneCount: number, failedCount: number): void` — payload `{ doneCount, failedCount, pending: doneCount+failedCount>0 }`

- [ ] **Step 1: Implement**

在 `oa-relay.ts` 于 confirm 常量旁追加：

```ts
/** 非当前会话完成/失败未读，或关窗期间当前会话结束时通知悬浮钮 */
export const OA_MSG_TASK_REMINDER = 'oa-agent-chat:task-reminder'

export function notifyTaskReminder(doneCount: number, failedCount: number): void {
  const done = Math.max(0, Math.floor(Number(doneCount) || 0))
  const failed = Math.max(0, Math.floor(Number(failedCount) || 0))
  postToOaParent(OA_MSG_TASK_REMINDER, {
    doneCount: done,
    failedCount: failed,
    pending: done + failed > 0,
  })
}
```

- [ ] **Step 2: 目视确认导出符号无 TS 错误**

Run: `npx vue-tsc --noEmit`（若过慢可只依赖后续 vitest/build）

- [ ] **Step 3: Commit（仅当用户要求）**

```bash
git add src/chat/oa-relay.ts
git commit -m "feat: 增加 task-reminder 宿主通知通道"
```

---

### Task 4: `embed.js` 双通道角标

**Files:**
- Modify: `E:/python_project/oa-agent-chat/public/embed.js`

**Interfaces:**
- Consumes: message type `oa-agent-chat:task-reminder` with `doneCount` / `failedCount`
- Produces: DOM 类名
  - 待确认：保留 `oa-agent-confirm-pending` + `.oa-agent-confirm-dot`（橙）
  - 任务：新增 `oa-agent-task-pending` + `.oa-agent-task-dot`（完成偏绿；若 `failedCount>0` 用红或红底）

- [ ] **Step 1: CSS 追加**（在现有 confirm 样式后）

```js
'#oa-agent-bubble-button.oa-agent-task-pending{box-shadow:0 4px 14px rgba(18,183,106,.4),0 0 0 2px rgba(18,183,106,.3)}' +
'#oa-agent-bubble-button.oa-agent-task-pending.oa-agent-task-has-failed{box-shadow:0 4px 14px rgba(240,68,56,.4),0 0 0 2px rgba(240,68,56,.3)}' +
'#oa-agent-bubble-button .oa-agent-task-dot{display:none;position:absolute;top:4px;left:4px;min-width:18px;height:18px;' +
'padding:0 5px;border-radius:999px;background:#12B76A;color:#fff;font:700 11px/18px system-ui,"Microsoft YaHei",sans-serif;' +
'text-align:center;box-shadow:0 0 0 2px #fff;box-sizing:border-box}' +
'#oa-agent-bubble-button.oa-agent-task-has-failed .oa-agent-task-dot{background:#F04438}' +
'#oa-agent-bubble-button.oa-agent-task-pending .oa-agent-task-dot{display:inline-block}' +
```

说明：task 点在左上、confirm 点在右上，双通道可同时亮；有待确认时保留 confirm 脉冲动画优先感。

- [ ] **Step 2: 状态与 sync**

```js
var pendingConfirmCount = 0
var pendingTaskDone = 0
var pendingTaskFailed = 0
var taskDot = el('span', { 'class': 'oa-agent-task-dot', 'aria-hidden': 'true' }, '!')
button.appendChild(taskDot) // confirmDot 已存在

function syncReminders() {
  var open = hasClass(win, 'oa-agent-open')
  // confirm
  if (pendingConfirmCount > 0 && !open) {
    addClass(button, 'oa-agent-confirm-pending')
    confirmDot.textContent = pendingConfirmCount > 9 ? '9+' : String(pendingConfirmCount)
  } else {
    removeClass(button, 'oa-agent-confirm-pending')
  }
  // task
  var taskTotal = pendingTaskDone + pendingTaskFailed
  if (taskTotal > 0 && !open) {
    addClass(button, 'oa-agent-task-pending')
    if (pendingTaskFailed > 0) addClass(button, 'oa-agent-task-has-failed')
    else removeClass(button, 'oa-agent-task-has-failed')
    taskDot.textContent = taskTotal > 9 ? '9+' : String(taskTotal)
  } else {
    removeClass(button, 'oa-agent-task-pending')
    removeClass(button, 'oa-agent-task-has-failed')
  }
  // title
  var bits = []
  if (!open && pendingConfirmCount > 0) bits.push(pendingConfirmCount + ' 项待确认')
  if (!open && taskTotal > 0) {
    if (pendingTaskFailed > 0) bits.push(pendingTaskFailed + ' 项失败')
    if (pendingTaskDone > 0) bits.push(pendingTaskDone + ' 项已完成')
  }
  button.title = bits.length ? title + '（' + bits.join('，') + '）' : title
  button.setAttribute('aria-label', button.title)
}
```

将原 `syncConfirmReminder` 调用全部改为 `syncReminders`（`open`/`hide`/message 处）。

- [ ] **Step 3: message 处理**

```js
if (data.type === 'oa-agent-chat:confirm-reminder') {
  // 保持现有 count 解析
  pendingConfirmCount = n
  syncReminders()
  return
}
if (data.type === 'oa-agent-chat:task-reminder') {
  if (frame && ev.source && ev.source !== frame.contentWindow) return
  var d = parseInt(data.doneCount, 10)
  var f = parseInt(data.failedCount, 10)
  if (isNaN(d) || d < 0) d = 0
  if (isNaN(f) || f < 0) f = 0
  if (!d && !f && data.pending) d = 1
  pendingTaskDone = d
  pendingTaskFailed = f
  syncReminders()
  return
}
```

- [ ] **Step 4: `open()` 时** 调用 `syncReminders()`（角标隐藏）；**不**清零 pending 计数（iframe 仍可能再推）；规格：关窗才显示。点进会话由 iframe clear 后再 notify 为 0。

- [ ] **Step 5: 手工检查清单**（无自动化）
  - 关窗 + postMessage task-reminder → 左上绿点
  - failedCount>0 → 红点
  - 同时 confirm → 右上橙 + 左上绿/红
  - 开窗 → 两点皆隐

- [ ] **Step 6: Commit（仅当用户要求）**

```bash
git add public/embed.js
git commit -m "feat: 悬浮钮支持完成/失败提醒角标"
```

---

### Task 5: `App.vue` 接线 mark / clear / notify

**Files:**
- Modify: `E:/python_project/oa-agent-chat/src/chat/App.vue`

**Interfaces:**
- Consumes: `markThreadAttention`, `clearThreadAttention`, `countThreadAttentions`, `notifyTaskReminder`, `notifyConfirmReminder`
- Produces: `attentionById` ref；传给侧栏；run 终态调用 mark；select 时 clear

- [ ] **Step 1: 状态与通知**

```ts
import {
  clearThreadAttention,
  countThreadAttentions,
  markThreadAttention,
  type ThreadAttention,
} from './thread-attention'
import { backToOa, notifyConfirmReminder, notifyTaskReminder, requestOaRelaunch } from './oa-relay'

const attentionById = ref<Record<string, ThreadAttention>>({})

function pushTaskReminder(extraDone = 0, extraFailed = 0) {
  const c = countThreadAttentions(attentionById.value)
  notifyTaskReminder(c.doneCount + extraDone, c.failedCount + extraFailed)
}

function noteRunFinished(ownerThread: string, ok: boolean) {
  if (!ownerThread) return
  const kind: ThreadAttention = ok ? 'done' : 'failed'
  const before = attentionById.value
  attentionById.value = markThreadAttention(before, ownerThread, kind, activeConversationId.value)
  // 当前会话结束：侧栏不记未读，但仍 pulse 给关窗悬浮钮
  if (ownerThread === activeConversationId.value) {
    pushTaskReminder(ok ? 1 : 0, ok ? 0 : 1)
    return
  }
  pushTaskReminder()
}

watch(
  attentionById,
  () => { pushTaskReminder() },
  { deep: true },
)
```

保留现有 `waiting_confirm` → `notifyConfirmReminder` 的 watch。

- [ ] **Step 2: 在 run 成功/失败落盘处调用 `noteRunFinished`**

成功路径（至少两处）：
- `pollRun` 内 `r.done && r.reply` 且 reply 非 error → `noteRunFinished(ownerThread, true)`；若 `r.reply.type === 'error'` → `false`
- SSE `send` 正常结束且非 abort → 按 `r.reply.type !== 'error'` 调用
- catch 写 error reply 后 → `noteRunFinished(ownerThread, false)`

`pending` 转 poll **不要**当完成。

- [ ] **Step 3: `selectConversation` 开头 clear**

```ts
async function selectConversation(id: string) {
  if (id === activeConversationId.value) return
  attentionById.value = clearThreadAttention(attentionById.value, id)
  // ... existing
}
```

- [ ] **Step 4: 模板透传**

```vue
:attention-by-id="attentionById"
```

给 `ConversationSidebar`（经 AppLayout 若需透传则一并加 prop）。

检查 `AppLayout.vue` 是否原样透传 sidebar props；若 sidebar 直接在 `App.vue` 使用则只改 App。

- [ ] **Step 5: 手动走查要点**
  - 会话 A 发送后立刻切 B，等 A 完成 → B 侧栏 A 有完成标；点 A 标消失
  - 关窗等完成 → 悬浮左上点；打开窗点消失（若仍在 A 且曾 pulse，打开后计数靠再次 notify；若 A 非 active 则侧栏仍有直至点进）

- [ ] **Step 6: Commit（仅当用户要求）**

```bash
git add src/chat/App.vue src/chat/components/AppLayout.vue
git commit -m "feat: 会话完成/失败时通知侧栏与悬浮钮"
```

---

### Task 6: 侧栏未读 UI

**Files:**
- Modify: `E:/python_project/oa-agent-chat/src/chat/components/ConversationSidebar.vue`

**Interfaces:**
- Consumes: `attentionById?: Record<string, ThreadAttention>`
- 排序：`sortConversationsByRunStatus(base, runStatusById, attentionById)`

- [ ] **Step 1: props + filtered**

```ts
import type { ThreadAttention } from '../thread-attention'
import { CircleCheck } from '@element-plus/icons-vue' // 或现有图标集中的 Check

attentionById?: Record<string, ThreadAttention>

const filtered = computed(() => {
  // ... filter query ...
  return sortConversationsByRunStatus(base, props.runStatusById ?? {}, props.attentionById ?? {})
})

function attentionOf(id: string): ThreadAttention | undefined {
  return props.attentionById?.[id]
}
```

- [ ] **Step 2: 标题行徽章**

在现有 run-badge 之后（或 `v-else-if` 链末端）增加：

```vue
<span
  v-if="attentionOf(c.id) === 'done' && runStatus(c.id) !== 'running'"
  class="run-badge run-attention-done"
  title="有新完成"
  aria-label="有新完成"
>
  <el-icon :size="14"><CircleCheck /></el-icon>
</span>
<span
  v-else-if="attentionOf(c.id) === 'failed' && runStatus(c.id) !== 'running' && runStatus(c.id) !== 'waiting_confirm'"
  class="run-badge run-attention-failed"
  title="有新失败"
  aria-label="有新失败"
>
  <el-icon :size="13"><CircleClose /></el-icon>
</span>
```

注意：若 `runStatus === 'failed'` 已有失败标，未读失败可用同一图标加 `run-attention-failed` 强调（未读描边）；避免两个失败标并排——优先显示 `attention_failed` 样式覆盖普通 failed。

推荐渲染优先级：`running` > `waiting_confirm` > `attention_failed` / `failed` > `attention_done`。

- [ ] **Step 3: CSS**

```css
.run-attention-done {
  color: #12b76a;
  background: #ecfdf3;
}
.run-attention-failed {
  color: #f04438;
  background: #fef3f2;
  box-shadow: 0 0 0 2px rgba(240, 68, 56, 0.25);
}
```

- [ ] **Step 4: Commit（仅当用户要求）**

```bash
git add src/chat/components/ConversationSidebar.vue src/chat/App.vue
git commit -m "feat: 侧栏展示会话完成/失败未读标记"
```

---

### Task 7: Composer 去掉附件/当前页气泡

**Files:**
- Modify: `E:/python_project/oa-agent-chat/src/chat/components/Composer.vue`

- [ ] **Step 1: 改 template**

将：

```vue
<el-tooltip content="添加附件，发送时再上传" placement="top">
  <button type="button" class="tool-btn" @click="pickFiles">
    ...
  </button>
</el-tooltip>
<el-tooltip v-if="pageAgentAvailable" :content="..." placement="top">
  <button ...>
    ...
  </button>
</el-tooltip>
```

改为无 tooltip 的按钮（保留 `v-if="pageAgentAvailable"` 在按钮上）：

```vue
<button type="button" class="tool-btn" @click="pickFiles">
  <el-icon :size="16"><Paperclip /></el-icon>
  <span>附件</span>
</button>
<button
  v-if="pageAgentAvailable"
  type="button"
  :class="['tool-btn', { active: pendingPageAttach }]"
  @click="emit('toggle-page-attach')"
>
  <el-icon :size="16"><Monitor /></el-icon>
  <span>当前页</span>
</button>
```

保留右侧发送/停止的 `el-tooltip`。

- [ ] **Step 2: 目视确认无残留**

搜索该文件：`添加附件` / `附带当前 OA` 应不存在。

- [ ] **Step 3: Commit（仅当用户要求）**

```bash
git add src/chat/components/Composer.vue
git commit -m "fix: 去掉附件与当前页按钮的气泡提示"
```

---

### Task 8: `EXPORT_HINT` 提示词（oa-langGraph）

**Files:**
- Modify: `E:/python_project/oa-langGraph/backend/oa_agent/runtime/graphs/oa_assistant.py`（`EXPORT_HINT`）
- Create: `E:/python_project/oa-langGraph/backend/tests/test_export_hint_prompt.py`

**Interfaces:**
- Produces: 扩展后的 `EXPORT_HINT` 字符串（仍拼进导出相关 system 提示）

- [ ] **Step 1: Write failing test**

```python
"""导出格式提示：未指定时自动选或先问。"""
from oa_agent.runtime.graphs import oa_assistant as m


def test_export_hint_covers_auto_format_and_ask():
    text = m.EXPORT_HINT
    assert "format" in text.lower() or "格式" in text
    assert "xlsx" in text.lower()
    assert "询问" in text or "先问" in text
    assert "builtin.export" in text
    assert "导出.xlsx" in text  # 仍禁止硬填


def test_export_hint_wired_into_source():
    src = open(m.__file__, encoding="utf-8").read()
    assert "EXPORT_HINT" in src
    assert "prompt + EXPORT_HINT" in src or "+= EXPORT_HINT" in src or "+ EXPORT_HINT" in src
```

- [ ] **Step 2: Run — expect FAIL**（缺「询问/先问」等）

Run（在 langGraph backend 环境）:  
`pytest backend/tests/test_export_hint_prompt.py -q`

- [ ] **Step 3: 替换 `EXPORT_HINT`**

```python
EXPORT_HINT = (
    "\n- 员工要求导出、下载、保存为文件、发文件/表格时，必须调用工具 builtin.export，"
    "不要只用文字声称已经导出，也不要回复「还没有可导出的内容」。"
    "若本轮已有查询/工具步骤，export 的 content 必须用 {\"$from_step\":N} 引用该步结果，"
    "禁止把思考过程、计划说明或英文推理写入 content；"
    "仅当没有可引用步骤、且员工明确给出要写入的正文时，才直接填 content（表格用 CSV：首行表头）；"
    "多份结果需要汇总时，先整理成完整正文再写入 content，或分步 $from_step；"
    "filename 可省略，用户没指定时不要填「导出.xlsx」。"
    "格式（format）规则："
    "若员工已指定格式或文件名扩展名（xlsx/csv/html/md/json/txt），按指定填写；"
    "若未指定：表格或 headers/rows/CSV 感强用 xlsx；合法 JSON 用 json；Markdown 结构明显用 md；短纯文本用 txt，并直接导出；"
    "若内容无法明确归类（长叙述、混合内容、多种格式都合理），先用文字询问员工要哪种格式，本轮不要调用 builtin.export；"
    "自动选定格式并导出成功后，在回复中简短说明实际格式（如「已导出为 Excel（.xlsx）」）。\n"
)
```

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit（仅当用户要求；在 oa-langGraph 仓）**

```bash
git add backend/oa_agent/runtime/graphs/oa_assistant.py backend/tests/test_export_hint_prompt.py
git commit -m "feat: 导出提示词支持自动选格式或先询问"
```

---

### Task 9: 端到端验收（对照规格 §4）

**Files:** 无新文件

- [ ] **Step 1: 跑前端相关单测**

```bash
cd E:/python_project/oa-agent-chat
npx vitest run src/chat/thread-attention.spec.ts src/chat/thread-runs.spec.ts
```

Expected: PASS

- [ ] **Step 2: 跑后端提示词测试**

```bash
cd E:/python_project/oa-langGraph
pytest backend/tests/test_export_hint_prompt.py -q
```

Expected: PASS

- [ ] **Step 3: 手工清单（embed + 对话页）**

1. 悬停「附件」「当前页」无 Element 气泡；发送/停止仍有。
2. A 运行中切 B，A 成功 → 侧栏 A 完成标；点 A 消失。
3. 同上失败路径 → 失败未读；点进消失。
4. 关窗后任务完成 → 悬浮左上 task 点；有待确认时右上橙点可并存。
5. （可选）对话里「导出」表格数据 → 回复提及 xlsx；模糊内容 → 先问格式。

- [ ] **Step 4: 对照规格逐条勾掉；缺口记入回复给用户**

---

## Spec coverage self-check

| 规格项 | Task |
|--------|------|
| Composer 去气泡 | Task 7 |
| attention_done / failed 状态 | Task 1 |
| 非当前会话才侧栏未读 | Task 1 + 5 |
| 当前会话关窗 pulse | Task 5 `noteRunFinished` |
| select 清除 | Task 5 |
| 侧栏 UI + 排序 | Task 2 + 6 |
| confirm-reminder 保留 | Task 4/5 不改坏 |
| task-reminder 新通道 | Task 3 + 4 |
| EXPORT_HINT 自动/询问 | Task 8 |
| 验收 | Task 9 |

## Placeholder scan

无 TBD/TODO；接口与代码块已写明。

## Type consistency

- `ThreadAttention = 'done' | 'failed'` 贯穿 Task 1/2/5/6
- Message type 字符串 `oa-agent-chat:task-reminder` 在 Task 3/4 一致
- `notifyTaskReminder(doneCount, failedCount)` 签名一致
