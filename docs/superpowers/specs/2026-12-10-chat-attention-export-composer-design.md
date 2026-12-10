# 对话关注提醒 / 导出格式 / Composer 气泡

日期：2026-12-10  
仓库：`oa-agent-chat`（主）+ `oa-langGraph`（导出提示词）

## 背景

员工反馈三件事：

1. 对话页底部「附件」「当前页」按钮的 hover 气泡多余。
2. 关闭聊天窗后，后台任务完成时悬浮钮没有提醒；不在该会话时，完成也应有标记，点进后消失。
3. 导出未指定格式时，应能按内容自动选合适格式，或先询问用户。

## 决策摘要

| 项 | 方案 | 说明 |
|----|------|------|
| Composer 气泡 | 去掉附件/当前页 tooltip | 不改发送/停止 tooltip |
| 关注提醒 | **B** 双通道 | 待确认与完成/失败分消息、分样式 |
| 导出格式 | **B** 提示词 | 改 `EXPORT_HINT`；不改服务端 format 推断 |

场景偏好（已确认）：关窗悬浮钮 + 开窗侧边栏都要；成功/失败/待确认都需可被注意到；导出「能判则自动、模糊则问」。

---

## 1. Composer 去掉气泡

**文件：** `src/chat/components/Composer.vue`

- 去掉「附件」「当前页」外层 `el-tooltip`。
- 保留按钮文案、图标、当前页选中态、上方「将附带：…」状态条。
- 不改「发送」「停止生成」的 tooltip。
- 不加 `title`（已有可见文字）。

---

## 2. 关注提醒（双通道）

### 2.1 前端状态（按 thread）

| 状态 | 含义 | 生命周期 |
|------|------|----------|
| `running` | 进行中 | 现有 |
| `waiting_confirm` | 待确认 | 现有；确认卡未处理完持续 |
| `attention_done` | 未读完成 | 非当前会话或关窗时成功结束 → 点进该会话清除 |
| `attention_failed` | 未读失败 | 同上，失败结束 → 点进清除 |

仅内存态，不写 localStorage（避免刷新后陈旧角标）。待确认以会话内真实确认卡为准。

### 2.2 触发与清除

iframe **不能**可靠得知宿主窗是否打开；展示「关窗才亮」由 `embed.js` 负责（与现待确认相同）。聊天侧触发规则：

**侧边栏未读（`attention_done` / `attention_failed`）：**  
某 thread 的 run 经 SSE/poll 结束（成功或失败）时：

- 若 `activeConversationId === ownerThread` → **不**写入侧边栏未读；
- 若 `activeConversationId !== ownerThread` → 写入对应未读状态。

**悬浮钮（含「正在看的会话在关窗期间完成」）：**  
每次完成/失败未读集合变化时 `notifyTaskReminder`；此外，**当前会话** run 结束时也向宿主发一次 task-reminder（可带 `pulse`/计入 done/failed），以便关窗时悬浮钮能亮。宿主在 `open()` 时清除悬浮展示；侧边栏不因 pulse 单独留标。

**清除侧边栏未读：** 用户 `select` 进入该会话 → 清除该 thread 的 `attention_done` / `attention_failed`。  
待确认：状态不再是 `waiting_confirm` 后自然消失。

### 2.3 开窗：侧边栏

**文件：** `ConversationSidebar.vue` + `App.vue` / `thread-runs.ts`（按需扩展）

- 保留：进行中、待确认、失败角标。
- 新增：未读完成独立标记（绿色勾/点）。
- 未读失败：在失败角标上体现未读（或独立小红点）；点进后去掉未读样式。
- 排序优先级：进行中 > 待确认 / 未读失败 > 未读完成 > 其它。

### 2.4 关窗：悬浮钮双通道

**文件：** `src/chat/oa-relay.ts`、`public/embed.js`、`App.vue`

| 通道 | postMessage type | 样式 | 数据 |
|------|------------------|------|------|
| 1（保留） | `oa-agent-chat:confirm-reminder` | 橙色待确认角标 | `{ count }` |
| 2（新增） | `oa-agent-chat:task-reminder` | 与待确认分开的绿/红完成失败汇总 | `{ doneCount, failedCount }` |

行为约定：

- 聊天窗 **打开** 时：悬浮钮不展示这两类提醒角标（与现待确认一致：仅关窗可见）。
- 有待确认时优先待确认视觉；可叠加完成/失败未读数，互不覆盖通道状态。
- iframe 销毁前最后一次 reminder 由宿主保留（与现待确认一致）。

新增 `notifyTaskReminder(doneCount, failedCount)`（或等价 API），在未读集合变化时调用；待确认仍走 `notifyConfirmReminder`。

### 2.5 关键边界

- 并行多会话：每个 thread 独立未读；悬浮钮展示汇总数量。
- 重新进入/刷新 iframe：完成/失败未读清空；待确认按历史消息中的确认卡重建。

---

## 3. 导出格式（提示词）

**文件：** `oa-langGraph` → `backend/oa_agent/runtime/graphs/oa_assistant.py` 中 `EXPORT_HINT`（必要时同步工具说明文案）

写入规则：

1. 用户已指定格式或文件名扩展名 → 按指定填 `format` / `filename`。
2. 未指定时按内容判断后直接导出：
   - 表格 / headers+rows / CSV 感强 → `xlsx`
   - 合法 JSON → `json`
   - Markdown 结构明显 → `md`
   - 短纯文本 → `txt`
3. 无法明确归类（长叙述、混合内容、多种格式都合理）→ **先文字询问格式，本轮不调用** `builtin.export`。
4. 自动导出成功后，回复中简短说明实际格式。
5. 未指定文件名时仍不要硬填「导出.xlsx」。

**明确不做：**

- 不改 `export_formats.normalize_format` 兜底；
- 不加服务端 `suggest_export_format`；
- 不加格式确认卡。

**已知风险：** 依赖模型遵守提示词；若误导过多，后续再升级服务端推断。

---

## 4. 验收标准

1. 悬停「附件」「当前页」不再出现 Element Plus 气泡；发送/停止仍可有 tooltip。
2. 会话 A 运行中切到会话 B 或关闭聊天窗，A 成功结束后：侧边栏 A 有未读完成标；关窗时悬浮钮有 task-reminder；点进 A 后完成未读消失。
3. 同上路径失败：出现未读失败提醒，点进后消失。
4. 待确认提醒通道与完成/失败通道独立，样式可区分。
5. 用户说「导出成 csv」→ 按 csv；只说「导出」且内容为表格 → 模型应走 xlsx 并说明；内容模糊 → 先问格式再导出。

## 5. 非目标

- 未读状态服务端持久化 / 跨设备同步
- 导出格式服务端强制推断或确认卡
- 改动发送/停止按钮的 tooltip 文案
