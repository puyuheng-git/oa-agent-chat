# 对话页：多会话并行、侧栏运行态、当前页菜单路径

日期：2026-12-10  
仓库：`oa-agent-chat`  
状态：设计已评审（对话确认），待实现计划

## 背景与问题

当前对话页存在三类体验缺口：

1. 左侧历史会话无法看出哪些会话仍在执行任务。
2. 发送中（全局 `sending`）会静默拦截「切换会话 / 新建会话」，用户无法并行处理其他事。
3. 选中「当前页」时只有固定提示「将附带当前 OA 页面」，看不到菜单路径或页面标题。

## 目标

- 支持**多会话并行跑任务**：切走/新建不打断其他会话中的 run。
- 侧栏用醒目标记表达会话运行态，并按状态置顶排序。
- 选中「当前页」时，在 Composer 预览与已发送气泡中展示菜单路径（无路径则退化为页面标题）。

## 非目标（本次不做）

- 后端 `listThreads` 增加 `active_run_status`（方案 B）；刷新后客户端状态丢失可接受。
- 进行中会话的跨浏览器标签同步。
- 改变同一会话内「进行中禁止再发一条」的约束。
- 为待确认/失败增加额外操作入口（仅标记与排序）。

## 方案选择

采用 **方案 A：前端 RunRegistry**：

- 会话级生命周期表驱动并行与侧栏状态。
- 去掉基于全局 `sending` 的导航锁。
- 菜单路径由 page-agent 扩展采集并在 UI 展示。

## 1. 多会话并行与 RunRegistry

### 数据结构

新增会话级状态表（概念名 `threadRuns`）：

```ts
type ThreadRunStatus = 'running' | 'waiting_confirm' | 'failed'

interface ThreadRunState {
  status: ThreadRunStatus
  runId?: string
  // 该会话绑定的 abort / poll / adapter 句柄（实现细节）
}
```

`App.vue`（或抽出的 composable）维护 `Map<threadId, ThreadRunState>`（或等价响应式结构）。

### 行为

| 操作 | 行为 |
|------|------|
| 新建会话 | 立即创建空会话并可发送；**不** abort 其他会话 run |
| 切换会话 | **不** abort 后台 run；结果写回原会话 messages |
| 切回进行中会话 | 展示该会话最新消息；TaskInspector 绑定该会话当前 run（若有） |
| 当前会话发送 | 仅当**该会话**非 `running` 时可发；可停止该会话生成 |
| Composer `sending` | 按**当前打开会话**计算，不再全局锁导航 |

### 状态迁移

```
(无) --发送/流式/poll未结束--> running
running --进入人工确认--> waiting_confirm
waiting_confirm --确认后继续执行--> running
waiting_confirm / running --终态失败--> failed
running / waiting_confirm --终态成功--> 清除标记
failed --该会话再次发送成功进入 running--> running（覆盖失败标记）
```

说明：

- `running` **包含** SSE 流式输出与切走后的后台 `pollRun`。
- `waiting_confirm`、`failed` 使用**不同**侧栏标记，不使用进行中动效。
- 同一会话内仍禁止并发双发。

### 实现要点（相对现状）

- 移除 `newChat` / `selectConversation` 中 `if (sending.value) return`。
- 将「进行中」相关句柄从全局单例改为按 `threadId` 索引（至少：`abortCtrl`、`poll` 定时器、与该会话相关的 live adapter 同步目标）。
- 切会话时：`dispose` 仅清理**视图层**绑定（如当前 TaskInspector），**不得**默认 abort 其他会话的网络/轮询。

### 已知限制（方案 A）

整页刷新后，RunRegistry 清空；在再次拉到进行中 run 或用户重新发送前，侧栏可能暂时无标记。本次不补后端字段。

## 2. 侧栏状态标记与排序

### 展示

`ConversationSidebar` 接收 `runStatusById`（由 Registry 派生）。

| 状态 | UI | Tooltip |
|------|-----|---------|
| `running` | 动态图标 + 醒目动效（脉冲/旋转等） | 任务进行中 |
| `waiting_confirm` | 静态「待确认」图标（琥珀色） | 等待确认 |
| `failed` | 静态「失败」图标（红色） | 任务失败 |
| 无 / 成功结束 | 无标记 | — |

动效仅用于 `running`。

### 排序

在现有列表（及搜索过滤结果）上稳定排序：

1. `running` 置顶  
2. `waiting_confirm` 与 `failed` 次之（二者同级，组内保持原相对顺序 / `updatedAt`）  
3. 其余会话保持原时间序  

同优先级内不额外打乱后端/本地已有顺序，除上述分组外不引入 pin 字段。

## 3. 当前页菜单路径

### 数据采集

- `PageInfo` 增加可选字段：`menuPath?: string[]`（如 `['合同管理','合同列表']`）。
- page-agent 在构建快照时尝试从 OA 面包屑/菜单区域解析；解析失败则 `menuPath` 为空或不返回。
- UI 展示文案：`menuPath.join(' / ')`；若为空则退化为 `page.title`。

### UI

| 位置 | 内容 |
|------|------|
| Composer 已选「当前页」预览 | 显示路径或标题（不再仅固定「将附带当前 OA 页面」） |
| 已发送用户气泡 | 「已附带页面」旁/下展示同一路径或标题 |
| 模型侧 Markdown 快照 | 同步写入菜单路径字段，便于 Agent 理解 |

### 时机

- 打开「当前页」时尽量轻量拉取预览元数据（至少 `title` + `menuPath`）。
- 真正发送时仍走完整 `requestPageSnapshot`；失败策略保持现状（告警后可纯文本发送等既有逻辑）。

## 错误处理与边界

- 切换会话失败/加载历史：与现网一致，不因并行改动放宽校验。
- 停止生成：只 abort **当前会话**对应 run；其他会话不受影响。
- 删除会话：清理该 `threadId` 的 Registry 项，并 abort 其未完成请求（避免写回已删会话）。
- 页面路径采集失败：静默退化为标题，不阻断附带页面。

## 测试要点

- 会话 A 发送进行中时，可新建会话 B 并发送；两侧栏均显示 `running` 动效且 A/B 均置顶分组正确。
- A 进行中切到 B 再切回 A：A 的流式/最终结果完整，不因切换丢失。
- A 进入待确认：侧栏为待确认标记并排在进行中之后；确认继续后恢复 `running`。
- A 失败：红色失败标记；再次发送后变为 `running`。
- 选中当前页：有面包屑时预览与气泡显示 `A / B / C`；无面包屑时显示标题。
- 搜索过滤后排序规则仍成立。

## 主要改动面（实现时）

- `src/chat/App.vue`：导航锁、按会话发送态、Registry 集成  
- `src/chat/components/ConversationSidebar.vue`：标记 UI + 排序  
- `src/chat/components/Composer.vue` / `UserMessage.vue`：路径预览与气泡展示  
- `src/page-agent/types.ts` + snapshot 构建：`menuPath`  
- `src/chat/page-snapshot-md.ts`：Markdown 输出路径  
- 必要时抽出 `useThreadRuns`（或同级模块）避免 `App.vue` 继续膨胀  

## 验收标准

1. 任务进行中可切换/新建会话，且可多会话同时跑。  
2. 侧栏对进行中 / 待确认 / 失败有区分标记；进行中有动态醒目效果。  
3. 排序：进行中 → 待确认/失败 → 其他。  
4. 选中当前页时预览与已发送气泡展示菜单路径或标题回退。  
5. 不引入后端线程 run 状态字段（方案 A 边界清晰）。
