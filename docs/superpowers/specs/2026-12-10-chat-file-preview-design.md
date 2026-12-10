# 对话页右侧预览 + 文档中心重做

日期：2026-12-10  
仓库：`oa-agent-chat`（主）+ `oa-langGraph`（导出下载鉴权）

## 背景

1. 对话页右侧仅有任务检查器；文件预览靠 Drawer，体验割裂。
2. 文档中心刚改成「左导出 / 右上传」双栏，需要改为「左统一列表 + 右预览」，并与对话页共用预览能力。
3. Office（Word/Excel）希望用微软在线预览：`https://view.officeapps.live.com/op/view.aspx?src=`。

## 决策摘要

| 项 | 方案 | 说明 |
|----|------|------|
| 对话页右侧结构 | **方案 2** | 任务检查器与文件预览两个面板叠放，菜单只控制显示谁 |
| 悬浮菜单 | 右栏左上角 | 可折叠；选项：任务检查器 / 文件预览 |
| 预览内容模型 | 单文件选中 | 未选中显示空态；双击文件自动进入预览 |
| 双击入口 | 全部 | 检查器产物、对话附件、导出文件链接 |
| 文档中心布局 | 左列表 + 右预览 | 上传与导出混排，标签区分 |
| 共用方式 | **A** | 同一预览组件 + 同一类型模型；各页各自挂载实例，不共享运行时选中 |
| Office Online | 仅导出票据 | `GET /exports/{ticket}` **去掉 Bearer**（ticket 即密钥） |
| 附件下载 | 仍要登录 | 无公网链的 Office 附件：说明 + 下载 |

---

## 1. 对话页右侧栏

### 1.1 结构

- 右侧仍占用现有 inspector 宽度（`--ds-inspector-w`）。
- 内部两个面板叠放：
  - `task`：现有任务检查器内容（进度 / 步骤 / 工具 / 产物 / 审批）
  - `preview`：`FilePreviewPanel`
- 同一时刻只显示一个；切换不销毁另一侧状态（可选保留 scroll / 上次预览文件）。

### 1.2 悬浮菜单

- 位置：右栏区域**左上角**悬浮。
- 展开：两项 — 「任务检查器」「文件预览」；当前 mode 高亮。
- 折叠：收成小按钮/角标，点击再展开。
- 与右栏关闭按钮的关系：顶栏「开关检查器」仍控制整栏显隐；栏内菜单只切换 mode。

### 1.3 双击进入预览

触发后：

1. 若右侧栏关闭 → 打开。
2. `railMode = preview`。
3. 写入统一 `PreviewFile` 模型并交给 `FilePreviewPanel`。

| 入口 | 行为说明 |
|------|----------|
| 任务检查器 `ArtifactCard` | 双击整卡，或点原「预览」按钮 → 均进入右栏预览（不再开 Drawer）；下载按钮不变 |
| 用户消息附件 | 单击仍可下载（或图片查看）；**双击**进右栏预览 |
| 助手导出文件名链接 | **双击**进预览；单击仍走鉴权/直链下载（导出可匿名直链） |

### 1.4 空态

- 未选中文件：「双击文件以预览」+ 支持类型简述（图片 / 文本·Markdown / PDF / Word·Excel 导出）。

---

## 2. 文档中心重做

### 2.1 布局

```
[ 左：统一文件列表 ] [ 右：FilePreviewPanel ]
```

- 去掉「导出 | 上传」双栏并排。
- 窄屏：上下堆叠（上列表、下预览）或列表全宽、预览抽屉——实现时优先上下堆叠，与现有 `<900px` 断点一致。

### 2.2 左侧列表

- 单列混排上传 + 导出；每行标签：`上传` / `导出`。
- 筛选：文件名搜索（防抖 ~300ms）+ 时间预设 `全部 | 今天 | 近7天 | 近30天`（默认全部，最新排序）。
- 分页：触底加载；后端继续 `q` / `created_from`；**省略 `origin`** 表示上传+导出全部（与现有 API 一致）。
- 交互：
  - 单击行：选中高亮 + 右侧预览。
  - 双击：与单击相同（进入预览）。
  - 下载按钮保留。
- 离开文档中心或切换主导航：**清空**文档中心侧 `previewFile`，避免串数据。

### 2.3 右侧预览

- 挂载与对话页相同的 `FilePreviewPanel` + `PreviewFile` 类型。
- **不**与对话页共享同一个运行时 ref（切导航互不影响）。

---

## 3. 共用预览能力（`FilePreviewPanel`）

| 类型 | 行为 |
|------|------|
| 图片 | 鉴权拉 Blob 或已有 `previewUrl` → `<img>` |
| Markdown / 纯文本 | 鉴权拉文本 → 渲染（md 可用现有轻量渲染或 `<pre>`；以实现时组件为准） |
| PDF | Blob URL → `<iframe>` / `<embed>` |
| Word / Excel（有 `exportTicket`） | `https://view.officeapps.live.com/op/view.aspx?src=` + **绝对公网**导出 URL（编码） |
| 其它 / 无 ticket 的 Office 附件 | 说明不可在线预览 + 下载按钮 |
| 加载中 / 失败 | 骨架或错误文案；可重试 / 下载 |

Office Online 约束：`src` 必须是微软能匿名 GET 的 URL → 仅导出票据接口满足（见 §4）。

---

## 4. 后端（`oa-langGraph`）

### 4.1 导出下载去 Bearer

- `GET /v1/chat/exports/{ticket}`：**不再依赖** `chat_auth` / Bearer。
- 现有 `take_export(ticket, oa)` 会校验 `row.oa == oa`；匿名后改为**仅凭 ticket** 读取（ticket 足够长且不可猜，视为能力密钥）。行记录仍不删除，可重复拉取（满足 Office Online 多次 GET）。
- 无效 / 不存在 ticket → 404。
- 附件下载、`documents/{id}/download`、owned file：**保持**登录态。

### 4.2 文档列表

- 维持现有 `q`、`created_from`、分页。
- `origin` 省略 = 上传+导出全部（供文档中心混排）；传入 `upload`/`export` 仍可用。

### 4.3 安全说明

- 导出 ticket 视为能力密钥；URL 泄露即可下载/被 Office Online 拉取。
- 不扩大到 file_id 类附件匿名下载。

---

## 5. 组件与文件

| 文件 | 职责 |
|------|------|
| `src/chat/preview-file.ts` | `PreviewFile` 类型、从 artifact/attachment/document/export 的适配、Office Online URL 构造 |
| `src/chat/components/FilePreviewPanel.vue` | 共用预览 UI |
| `src/chat/components/RightRail.vue` | 对话页右栏：叠放 + 悬浮菜单 + mode |
| `src/chat/components/DocumentsPanel.vue` | 左列表 + 右预览 |
| `src/chat/components/DocumentList.vue`（或等价） | 混排列表 + 筛选 + 分页（可由 `DocumentColumn` 演化） |
| `TaskInspector.vue` | 去掉 Drawer；产物双击向上抛事件 |
| `UserMessage.vue` / 导出链接处理 | 双击抛 `preview-file` |
| `DocumentPreviewDrawer.vue` | 对话路径废弃，不再挂载 |

---

## 6. 非目标

- 不做附件/文档的短期匿名预览链（本次不做 § 曾讨论的 B）。
- 不做完整 OnlyOffice / 自建转换服务。
- 不把文档中心与对话页的「当前预览文件」做成全局单例。
- 不改任务检查器业务语义（仅交互与壳层）。

---

## 7. 验收要点

1. 对话页右上/右栏可开关；栏内菜单可折叠并切换任务 / 预览。
2. 双击产物、附件、导出链接 → 自动打开右栏预览 mode。
3. 导出 Word/Excel 能在 Office Online iframe 打开（公网可访问环境下）。
4. 图片 / 文本 / PDF 在预览面板可见；无 ticket 的 Office 附件有说明+下载。
5. 文档中心：单列混排带标签；点行右侧预览；与对话页预览组件一致。
6. 未登录不能下附件；知道 ticket 可访问导出下载（与产品确认的风险一致）。
