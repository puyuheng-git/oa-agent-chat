# 历史会话悬停稳定 + 文档中心双栏分页

日期：2026-12-10  
仓库：`oa-agent-chat`（主）+ `oa-langGraph`（documents 查询参数）

## 背景

1. 对话页左侧历史会话：鼠标划过时列表抖动，布局偏挤。
2. 文档中心：需要左「导出的」、右「我上传的」分栏，并支持分页下拉加载；每栏可按文件名与时间筛选。

## 决策摘要

| 项 | 方案 | 说明 |
|----|------|------|
| 历史会话悬停 | **A** 固定槽位 | 左状态槽 + 右操作槽始终占宽；悬停只改透明度/背景，不做位移 |
| 状态图标 | 左侧固定槽 | 同时最多一个图标；无状态留空 |
| 文档中心布局 | **A** 固定双栏 | 去掉全部/上传/导出单选；左导出、右上传 |
| 文档筛选 | **B** 每栏独立 | 文件名搜索 + 时间预设（全部/今天/近7天/近30天） |
| 分页 | 触底加载 | 两栏各自 page，与历史会话一致 |
| 筛选数据 | 服务端 | API 增加 `q`、`created_from` |

---

## 1. 历史会话列表（防抖布局）

**文件：** `src/chat/components/ConversationSidebar.vue`

### 1.1 行结构

```
[状态槽 固定宽]  [标题 + meta]  [操作槽 固定宽]
```

- **状态槽**：始终占位（约 18–20px）。优先级仍为现有互斥分支（running / waiting_confirm / attention_failed / failed / attention_done）；无状态时留空，不塌缩。
- **主区**：标题单行省略；下方 channel + 相对时间。
- **操作槽**：重命名 / 删除始终在 DOM 中，固定宽度；默认 `opacity: 0` + `pointer-events: none`；`.conv:hover` 或 `.conv.active` 时可见。禁止再用 `display: none` ↔ `inline-flex` 切换。

### 1.2 交互与动效

- 去掉 `.conv:hover { transform: translateX(...) }`。
- 悬停仅背景色变化；操作按钮可保留轻微 hover 背景，不做 scale 位移（或极弱且不影响行高）。
- 不改会话选择、重命名、删除、触底加载逻辑。

### 1.3 验收

- 快速上下划过列表时，标题宽度与行位置无明显跳动。
- 有/无状态图标时标题起始列对齐。
- 未悬停时看不到操作按钮，但行宽不变。

---

## 2. 文档中心双栏 + 筛选 + 下拉加载

**文件（前端）：** `src/chat/components/DocumentsPanel.vue`、`src/chat/api.ts`  
**文件（后端）：** `oa-langGraph` `backend/oa_agent/chat/router.py` 的 `GET /v1/chat/documents`

### 2.1 布局

- 去掉顶部「全部 / 我上传的 / 导出的」`el-radio-group`。
- 主区左右两栏等高、各自独立纵向滚动：
  - 左：导出的（`origin=export`）
  - 右：我上传的（`origin=upload`）
- 窄屏（约 `<900px`）：上下堆叠（上导出、下上传）。

### 2.2 每栏控件

| 控件 | 行为 |
|------|------|
| 栏标题 | 「导出的」/「我上传的」+ `total` 数量 |
| 文件名 | 输入框；约 300ms 防抖后触发重新加载第 1 页 |
| 时间 | 快捷：`全部`（默认）/ `今天` / `近7天` / `近30天`；变更立即重载第 1 页 |
| 列表项 | 文件名、大小、时间；上传栏保留索引状态文案；下载按钮 |
| 滚动 | 触底（距底约 72px）加载下一页并 append；加载中 / 没有更多 / 空态文案 |

两栏状态完全独立（page、items、loading、hasMore、q、timePreset）。

### 2.3 API

现有：`page`、`page_size`、`origin`。

新增（可选）：

| 参数 | 含义 |
|------|------|
| `q` | 文件名模糊匹配（`LIKE %q%`），空则忽略 |
| `created_from` | ISO 日期时间下界；只返回 `created_at >= created_from` 的记录 |

排序保持：`created_at desc, id desc`。  
前端按时间预设计算本地日界 00:00 再转 ISO 传 `created_from`；选「全部」不传该参数。

权限与 origin 过滤逻辑不变（upload 仍要求 `in_message`；仅本人 oa + tenant）。

### 2.4 前端请求节奏

- 进入文档中心（`active`）：两栏并行拉第 1 页。
- 筛选变更：abort/忽略过期响应，重置 page=1，替换 items。
- 触底：`page+1` append；`items.length >= total` 或本页空 → `hasMore=false`。
- `page_size` 建议 20（与后端默认一致）。

### 2.5 验收

- 左右栏各自滚动、各自加载，互不影响。
- 文件名 / 时间筛选后列表与 total 正确，页码从 1 重计。
- 无数据、加载中、没有更多三种状态可见。
- 下载行为与现网一致。

---

## 3. 非目标

- 不改文档上传入口、导出生成链路。
- 不做文档删除/重命名。
- 不做跨栏统一筛选栏。
- 不改历史会话排序与 run 状态语义。

---

## 4. 实现顺序建议

1. 后端 `list_documents` 增加 `q` / `created_from`（含简单测试或手工验）。
2. 前端 `listDocuments` 透传新参数。
3. 重写 `DocumentsPanel` 双栏 + 筛选 + 触底加载。
4. 调整 `ConversationSidebar` 固定槽位与悬停样式。
5. 目测验收两侧交互。
