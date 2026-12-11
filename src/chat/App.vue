<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { errorMessage, setUnauthenticatedHandler } from '../shared/http'
import {
  clearTicket,
  createThread,
  deleteThread,
  getRun,
  getRunProgress,
  getThreadMessages,
  hasTicket,
  listThreads,
  mapThreadMessages,
  getDevStatus,
  openDevSession,
  openSession,
  patchThread,
  assistantDisplayFields,
  subagentThinkingText,
  pollSettings,
  refreshDelayMs,
  refreshSession,
  decideConfirmation,
  sendMessageStream,
  StreamAbortedError,
  uploadAttachments,
  switchThread,
  takeLaunchCode,
  threadDisplayTitle,
  wantsDevLogin,
  welcomeExamples,
  type ChatSessionInfo,
  type ChatThreadItem,
  type ConfirmationPendingData,
  type Reply,
  type SkillMenuItem,
} from './api'
import { withSessionGate } from './session-gate'
import DevLoginBar from './components/DevLoginBar.vue'
import { LiveAgentAdapter, MockAgentAdapter, mapRunStatus } from './agent/adapter'
import { exportArtifact } from './delivery'
import { isOrchestratorDownError, isSessionExpiredError } from './bootstrap-errors'
import {
  clearThreadAttention,
  countThreadAttentions,
  markThreadAttention,
  type ThreadAttention,
} from './thread-attention'
import { backToOa, notifyConfirmReminder, notifyTaskReminder, requestOaRelaunch } from './oa-relay'
import { composeWireMessage, probePageAgent, requestPageSnapshot } from './page-attach'
import { formatPageAttachLabel } from './page-attach-label'
import { deriveThreadRunStatus, type ThreadRunStatus } from './thread-runs'
import AppLayout from './components/AppLayout.vue'
import type { PreviewFile } from './preview-file'
import { canSendMessage } from './components/files-from-clipboard'
import {
  findReusableEmptyConversation,
  isConfirmedEmptyConversation,
} from './empty-conversation'
import {
  confirmSubmitKey,
  type AgentTask,
  type ChatMessage,
  type ConfirmDecision,
  type LocalConversation,
  type NavKey,
  type PendingAttachment,
} from './types'

const embedded = new URLSearchParams(window.location.search).get('embed') === '1'

type ShellState = 'loading' | 'ready' | 'expired' | 'no_launch' | 'dev_pending' | 'orchestrator_down'
const state = ref<ShellState>('loading')
const loadError = ref('')
const loadingTip = ref('')
const relaunchFailed = ref(false)
const relaunching = ref(false)
const storedLaunchCode = ref('')
const displayName = ref('')
const sessionOa = ref('')
const threadId = ref('')
const skills = ref<SkillMenuItem[]>([])
const chatEnabled = ref(false)
const examples = ref<string[]>([])
const maxChars = ref(500)
let poll = pollSettings({})

/** ?dev=1 且后端开发登录可用时展示顶栏。 */
const showDevBar = ref(false)
const devOa = ref('')
const devPassphrase = ref('')
const devSubmitting = ref(false)

const LOAD_SOFT_TIP_MS = 3000
const LOAD_ORCHESTRATOR_DOWN_MS = 15000
let loadSoftTipTimer: number | undefined
let loadFailTimer: number | undefined
/** ticket / office token 静默续期定时器 */
let sessionRefreshTimer: number | undefined

const input = ref('')
const attachments = ref<PendingAttachment[]>([])
/** OA 宿主是否加载了 page-agent.js */
const pageAgentAvailable = ref(false)
/** 用户已点选「附带当前页」，仅随下一次发送生效一次 */
const pendingPageAttach = ref(false)
/** Composer 预览：已选当前页时的菜单路径或标题 */
const pageAttachLabel = ref('')

const sidebarCollapsed = ref(typeof window !== 'undefined' ? window.innerWidth <= 768 : false)
const inspectorOpen = ref(typeof window !== 'undefined' ? window.innerWidth > 1100 : true)
const railMode = ref<'task' | 'preview'>('task')
const chatPreviewFile = ref<PreviewFile | null>(null)

function openChatPreview(file: PreviewFile) {
  chatPreviewFile.value = file
  railMode.value = 'preview'
  inspectorOpen.value = true
}
const memoryOpen = ref(false)
const activeNav = ref<NavKey>('conversations')

const conversations = ref<LocalConversation[]>([])
const activeConversationId = ref('')
const loadingMessages = ref(false)
/** 快速连点时，只采纳最后一次切换的结果。 */
let viewGen = 0
const messages = computed({
  get: () => conversations.value.find((c) => c.id === activeConversationId.value)?.messages ?? [],
  set: (list: ChatMessage[]) => {
    const c = conversations.value.find((x) => x.id === activeConversationId.value)
    if (c) {
      c.messages = list
      c.updatedAt = Date.now()
      if (list.length && !(c.title ?? '').trim()) {
        const firstUser = list.find((m) => m.role === 'user')
        if (firstUser) c.title = firstUser.text.slice(0, 24) || null
      }
    }
  },
})

/**
 * 多会话并行：send 开始时钉住 ownerThread。
 * SSE / poll / 失败写回走 patchMessagesForThread(ownerThread)。
 * 切会话只清当前视图，不 abort 其他会话。
 * 同一个 liveAdapter 仅在 activeConversationId === ownerThread 时刷新 currentTask。
 */
const sendingThreadIds = ref<Record<string, boolean>>({})
const abortByThread = new Map<string, AbortController>()
const lastRunIdByThread = new Map<string, string>()
const pollTimersByThread = new Map<string, Set<number>>()
/** 当前打开的会话是否在发送/流式/后台 poll 中。 */
const sending = computed(() => !!sendingThreadIds.value[activeConversationId.value])
const runStatusById = computed(() => {
  const sendingMap = sendingThreadIds.value
  const out: Record<string, ThreadRunStatus | undefined> = {}
  for (const c of conversations.value) {
    let lastAssistant: ChatMessage | undefined
    const msgs = c.messages
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i]?.role === 'assistant') {
        lastAssistant = msgs[i]
        break
      }
    }
    const status = deriveThreadRunStatus({
      sending: !!sendingMap[c.id],
      streaming: lastAssistant?.streaming,
      replyType: lastAssistant?.reply?.type ?? null,
    })
    if (status) out[c.id] = status
  }
  return out
})

/** 有待确认时通知 OA 悬浮钮；关闭聊天窗后仍能看到提醒 */
watch(
  runStatusById,
  (map) => {
    const count = Object.values(map).filter((s) => s === 'waiting_confirm').length
    notifyConfirmReminder(count)
  },
  { immediate: true, deep: true },
)

const attentionById = ref<Record<string, ThreadAttention>>({})

function pushTaskReminder(extraDone = 0, extraFailed = 0) {
  const c = countThreadAttentions(attentionById.value)
  notifyTaskReminder(c.doneCount + extraDone, c.failedCount + extraFailed)
}

/** run 未终态（待确认 / pending）时不应写入侧栏 attention。 */
function shouldMarkRunAttention(reply: { type?: string } | null | undefined): boolean {
  if (!reply) return false
  return reply.type !== 'confirmation_pending' && reply.type !== 'pending'
}

function noteRunFinished(ownerThread: string, ok: boolean) {
  if (!ownerThread) return
  const kind: ThreadAttention = ok ? 'done' : 'failed'
  const before = attentionById.value
  attentionById.value = markThreadAttention(before, ownerThread, kind, activeConversationId.value)
  // 当前会话结束：侧栏不记未读，但仍 pulse 给关窗悬浮钮（map 不变，不走 watch）
  if (ownerThread === activeConversationId.value) {
    pushTaskReminder(ok ? 1 : 0, ok ? 0 : 1)
  }
  // 非当前会话：仅 watch(attentionById) 推送，避免与末尾再 pulse 重复计数
}

watch(
  attentionById,
  () => {
    pushTaskReminder()
  },
  { deep: true },
)

const currentTask = ref<AgentTask | null>(null)
/** 最近一次真实 run_id，供打开检查器时回放进度。 */
const lastRunId = ref('')
const pollTimers = new Set<number>()
let onResize: (() => void) | undefined

const liveAdapter = new LiveAgentAdapter({
  onTask: (t) => {
    if (t && !t.mock) currentTask.value = t
    else if (!t && currentTask.value && !currentTask.value.mock) currentTask.value = null
  },
})
const mockAdapter = new MockAgentAdapter({
  onTask: (t) => {
    if (t?.mock) currentTask.value = t
    else if (!t && currentTask.value?.mock) currentTask.value = null
  },
})

async function syncLiveRunProgress(runId: string, runStatus: string, ownerThread: string) {
  if (ownerThread) lastRunIdByThread.set(ownerThread, runId)
  if (activeConversationId.value !== ownerThread) return
  lastRunId.value = runId
  try {
    const snap = await getRunProgress(runId)
    if (activeConversationId.value !== ownerThread) return
    if (snap) liveAdapter.applyProgress(snap)
    else liveAdapter.syncFromRun(runStatus)
  } catch {
    if (activeConversationId.value !== ownerThread) return
    liveAdapter.syncFromRun(runStatus)
  }
}

watch(inspectorOpen, async (open) => {
  if (!open) return
  const runId = lastRunId.value
  const ownerThread = activeConversationId.value
  if (!runId || !ownerThread) return
  try {
    const snap = await getRunProgress(runId)
    if (activeConversationId.value !== ownerThread) return
    if (snap) {
      liveAdapter.applyProgress(snap)
      return
    }
    const r = await getRun(runId)
    if (activeConversationId.value !== ownerThread) return
    if (r.run_status) liveAdapter.syncFromRun(mapRunStatus(r.run_status))
  } catch {
    /* 回放失败不打断检查器 */
  }
})

const skillNames = computed(() => skills.value.map((s) => s.display_name))
const placeholder = computed(() =>
  examples.value[0] ? `例如：${examples.value[0]}（Enter 发送，Shift+Enter 换行）` : undefined,
)
const sessionTitle = computed(() => {
  const c = conversations.value.find((x) => x.id === activeConversationId.value)
  return threadDisplayTitle(c?.title)
})

function uid(prefix: string) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function rememberExport(reply: Parameters<typeof exportArtifact>[0], ownerThread?: string) {
  const file = exportArtifact(reply)
  if (!file) return
  if (ownerThread && activeConversationId.value !== ownerThread) return
  const task = currentTask.value
  if (!task || task.mock) return
  if (!task.artifacts.some((a) => a.exportTicket === file.exportTicket)) task.artifacts.push(file)
}

/** 主 reply 之外的后续助手消息（如导出文件卡）追加到会话。 */
function appendFollowupReplies(
  ownerThread: string,
  replies: Reply[] | undefined | null,
  primary: Reply,
  runId?: string,
) {
  const list = Array.isArray(replies) && replies.length ? replies : primary.replies
  const items = Array.isArray(list) ? list : []
  const rest = items.length > 1 ? items.slice(1) : []
  if (!rest.length) return
  patchMessagesForThread(ownerThread, (msgs) => {
    for (const item of rest) {
      if (!item || typeof item !== 'object') continue
      const display = assistantDisplayFields(item.content || '')
      msgs.push({
        id: uid('msg'),
        role: 'assistant',
        text: display.text || item.content || '',
        thinking: display.thinking,
        thinkingActive: false,
        reply: item,
        runId,
        createdAt: Date.now(),
      })
      rememberExport(item, ownerThread)
    }
  })
}

function convFromThread(t: ChatThreadItem): LocalConversation {
  const raw = (t.title ?? '').trim()
  return {
    id: t.thread_id,
    title: raw || null,
    updatedAt: Date.parse(t.last_message_at || t.updated_at) || Date.now(),
    messages: [],
    lastChannel: t.last_channel,
  }
}

const THREAD_PAGE_SIZE = 50
const threadsPage = ref(0)
const threadsTotal = ref(0)
const threadsLoadingMore = ref(false)
const threadsHasMore = computed(() => {
  if (threadsPage.value <= 0) return false
  return conversations.value.length < threadsTotal.value
})

function mergeThreadList(items: ChatThreadItem[], mode: 'replace' | 'append' = 'replace') {
  const byId = new Map(conversations.value.map((c) => [c.id, c]))
  const mapped = items.map((t) => {
    const prev = byId.get(t.thread_id)
    return prev
      ? {
          ...convFromThread(t),
          messages: prev.messages,
          historyLoaded: prev.historyLoaded,
        }
      : convFromThread(t)
  })
  if (mode === 'replace') {
    conversations.value = mapped
    return
  }
  // 追加：保留已有顺序，只把新 id 接在后面
  const seen = new Set(conversations.value.map((c) => c.id))
  const extras: LocalConversation[] = []
  for (const c of mapped) {
    if (seen.has(c.id)) {
      const idx = conversations.value.findIndex((x) => x.id === c.id)
      if (idx >= 0) conversations.value[idx] = c
      continue
    }
    seen.add(c.id)
    extras.push(c)
  }
  if (extras.length) conversations.value = conversations.value.concat(extras)
}

/** 进入时优先有标题的会话；空白「新会话」仅在没有历史时保留。 */
function preferredConversationId(preferId?: string): string {
  const list = conversations.value
  if (!list.length) return preferId || ''
  const withTitle = list.find((c) => (c.title ?? '').trim())
  if (withTitle) {
    const preferred = preferId
      ? list.find((c) => c.id === preferId && (c.title ?? '').trim())
      : undefined
    return preferred?.id || withTitle.id
  }
  if (preferId && list.some((c) => c.id === preferId)) return preferId
  return list[0].id
}

async function loadThreads() {
  try {
    const res = await listThreads(1, THREAD_PAGE_SIZE)
    mergeThreadList(res.items, 'replace')
    threadsPage.value = res.page || 1
    threadsTotal.value = res.total ?? res.items.length
    // 服务端线程若不在列表（已删等），回落到列表首项，不要本地伪造空白会话
    if (threadId.value && !conversations.value.some((c) => c.id === threadId.value)) {
      threadId.value = conversations.value[0]?.id || ''
      activeConversationId.value = threadId.value
    }
  } catch (e) {
    ElMessage.error(errorMessage(e))
  }
}

async function loadMoreThreads() {
  if (threadsLoadingMore.value || !threadsHasMore.value) return
  threadsLoadingMore.value = true
  try {
    const nextPage = threadsPage.value + 1
    const res = await listThreads(nextPage, THREAD_PAGE_SIZE)
    if (!res.items.length) {
      threadsTotal.value = conversations.value.length
      threadsPage.value = nextPage
      return
    }
    mergeThreadList(res.items, 'append')
    threadsPage.value = res.page || nextPage
    threadsTotal.value = res.total ?? threadsTotal.value
  } catch (e) {
    ElMessage.error(errorMessage(e))
  } finally {
    threadsLoadingMore.value = false
  }
}

/** 从历史消息中取最新一条带 runId 的助手 run，供检查器回放。 */
function pickLastRunIdFromMessages(list: ChatMessage[]): string {
  for (let i = list.length - 1; i >= 0; i--) {
    const rid = list[i]?.runId
    if (rid) return rid
  }
  return ''
}

function rememberThreadMessages(id: string, items: Awaited<ReturnType<typeof getThreadMessages>>) {
  // 进行中的回复还在本地，服务端历史没有这轮，不能覆盖
  if (sendingThreadIds.value[id]) return
  const mapped = mapThreadMessages(items)
  const c = conversations.value.find((x) => x.id === id)
  // 历史重载会丢掉本地 blob previewUrl；按 file_id 从旧消息回收，避免切会话后图片空白
  if (c?.messages?.length) {
    const prevPreview = new Map<string, string>()
    for (const m of c.messages) {
      for (const a of m.attachments || []) {
        if (a.id && a.previewUrl) prevPreview.set(a.id, a.previewUrl)
      }
    }
    if (prevPreview.size) {
      for (const m of mapped) {
        for (const a of m.attachments || []) {
          if (a.id && !a.previewUrl && prevPreview.has(a.id)) {
            a.previewUrl = prevPreview.get(a.id)
          }
        }
      }
    }
  }
  if (c) {
    c.messages = mapped
    c.historyLoaded = true
  }
  if (activeConversationId.value !== id) return
  lastRunId.value = pickLastRunIdFromMessages(mapped) || lastRunId.value
  if (lastRunId.value) lastRunIdByThread.set(id, lastRunId.value)
  const lastFile = [...mapped].reverse().find((m) => exportArtifact(m.reply))
  const file = lastFile ? exportArtifact(lastFile.reply) : null
  if (file) {
    currentTask.value = {
      id: file.id,
      name: '导出文件',
      status: 'completed',
      progress: 100,
      createdAt: Date.now(),
      elapsedMs: 0,
      steps: [],
      tools: [],
      artifacts: [file],
      approvals: [],
      todos: [],
      mock: false,
    }
  }
}

async function loadMessagesForThread(id: string, gen = viewGen) {
  const cached = conversations.value.find((c) => c.id === id)?.historyLoaded
  if (!cached) loadingMessages.value = true
  try {
    const items = await getThreadMessages(id)
    if (gen !== viewGen) return
    rememberThreadMessages(id, items)
  } catch (e) {
    if (gen !== viewGen) return
    const status = (e as { status?: number }).status
    if (status === 401) {
      expire()
      return
    }
    ElMessage.error(errorMessage(e))
  } finally {
    if (gen === viewGen) loadingMessages.value = false
  }
}

function ensureActiveThread() {
  if (!activeConversationId.value && threadId.value) activeConversationId.value = threadId.value
}

function clearLoadTimers() {
  window.clearTimeout(loadSoftTipTimer)
  window.clearTimeout(loadFailTimer)
  loadSoftTipTimer = loadFailTimer = undefined
}

function markOrchestratorDown(message?: string) {
  clearLoadTimers()
  loadError.value = message ?? '无法连接到智能助手服务，请稍后再试。'
  state.value = 'orchestrator_down'
}

function startLoadTimers() {
  clearLoadTimers()
  loadingTip.value = ''
  loadSoftTipTimer = window.setTimeout(() => {
    if (state.value === 'loading') loadingTip.value = '正在连接…'
  }, LOAD_SOFT_TIP_MS)
  loadFailTimer = window.setTimeout(() => {
    if (state.value === 'loading') markOrchestratorDown('连接超时，智能助手服务可能暂时不可用。')
  }, LOAD_ORCHESTRATOR_DOWN_MS)
}

function clearSessionRefresh() {
  if (sessionRefreshTimer !== undefined) {
    window.clearTimeout(sessionRefreshTimer)
    sessionRefreshTimer = undefined
  }
}

function scheduleSessionRefresh(expiresIn: number) {
  clearSessionRefresh()
  const delay = refreshDelayMs(expiresIn)
  sessionRefreshTimer = window.setTimeout(async () => {
    sessionRefreshTimer = undefined
    if (state.value !== 'ready' || !hasTicket()) return
    try {
      const r = await refreshSession()
      scheduleSessionRefresh(r.expires_in)
    } catch (e) {
      const status = (e as { status?: number }).status
      if (status === 401) expire()
      // 其它错误稍后按最短间隔再试，避免短暂网络抖动直接踢出
      else scheduleSessionRefresh(60)
    }
  }, delay)
}

function expire(message?: string) {
  clearTicket()
  clearLoadTimers()
  clearSessionRefresh()
  abortEveryThread()
  if (message) loadError.value = message
  relaunchFailed.value = false
  state.value = 'expired'
}

async function probeDevLogin() {
  if (!wantsDevLogin()) {
    showDevBar.value = false
    return false
  }
  try {
    const st = await getDevStatus()
    showDevBar.value = !!st.enabled
  } catch {
    showDevBar.value = false
  }
  return showDevBar.value
}

function resetShellForIdentitySwitch() {
  abortEveryThread()
  clearTicket()
  conversations.value = []
  activeConversationId.value = ''
  threadId.value = ''
  displayName.value = ''
  sessionOa.value = ''
  currentTask.value = null
  lastRunId.value = ''
  liveAdapter.dispose()
  mockAdapter.dispose()
  skills.value = []
  examples.value = []
  chatEnabled.value = false
}

async function applyOpenedSession(s: ChatSessionInfo) {
  displayName.value = s.display_name
  sessionOa.value = (s.oa || '').trim()
  if (sessionOa.value) devOa.value = sessionOa.value
  threadId.value = s.thread_id || ''
  skills.value = s.skills ?? []
  chatEnabled.value = !!s.chat
  // 能力接口返回的是模型窗口换算后的入口上限（默认约 10 万字），不再是旧的 500 固定配置
  maxChars.value = s.message_max_chars ?? 100000
  poll = pollSettings(s)
  examples.value = welcomeExamples(skills.value)
  activeConversationId.value = threadId.value
  await loadThreads()
  const preferred = preferredConversationId(threadId.value || activeConversationId.value)
  if (preferred && preferred !== activeConversationId.value) {
    try {
      const sw = await withSessionGate(() => switchThread(preferred))
      threadId.value = sw.thread_id
      activeConversationId.value = preferred
    } catch {
      ensureActiveThread()
    }
  } else {
    ensureActiveThread()
  }
  if (activeConversationId.value) await loadMessagesForThread(activeConversationId.value)
  state.value = 'ready'
  scheduleSessionRefresh(s.expires_in || 1800)
  void refreshPageAgentAvailability()
}

async function refreshPageAgentAvailability() {
  if (!embedded) {
    pageAgentAvailable.value = false
    pendingPageAttach.value = false
    pageAttachLabel.value = ''
    return
  }
  try {
    pageAgentAvailable.value = await probePageAgent()
  } catch {
    pageAgentAvailable.value = false
  }
  if (!pageAgentAvailable.value) {
    pendingPageAttach.value = false
    pageAttachLabel.value = ''
  }
}

async function togglePageAttach() {
  if (!pageAgentAvailable.value) {
    ElMessage.warning('当前 OA 页未加载 page-agent.js，无法附带页面')
    return
  }
  const next = !pendingPageAttach.value
  pendingPageAttach.value = next
  if (!next) {
    pageAttachLabel.value = ''
    return
  }
  try {
    const snapshot = await requestPageSnapshot()
    if (!pendingPageAttach.value) return
    pageAttachLabel.value = formatPageAttachLabel(snapshot.page?.menuPath, snapshot.page?.title)
  } catch {
    if (!pendingPageAttach.value) return
    pageAttachLabel.value = '当前 OA 页面'
  }
}

async function onDevLoginSubmit() {
  if (devSubmitting.value) return
  const oa = devOa.value.trim()
  const passphrase = devPassphrase.value
  if (!oa || !passphrase) {
    ElMessage.warning('请填写 OA 号与开发口令')
    return
  }
  devSubmitting.value = true
  loadError.value = ''
  try {
    const switching = hasTicket() || state.value === 'ready'
    if (switching) resetShellForIdentitySwitch()
    state.value = 'loading'
    startLoadTimers()
    const s = await openDevSession(oa, passphrase)
    clearLoadTimers()
    loadingTip.value = ''
    await applyOpenedSession(s)
    ElMessage.success(switching ? '已切换身份' : '开发登录成功')
  } catch (e) {
    clearLoadTimers()
    loadingTip.value = ''
    loadError.value = errorMessage(e)
    if (isOrchestratorDownError(e)) {
      markOrchestratorDown(loadError.value)
      return
    }
    ElMessage.error(loadError.value)
    state.value = showDevBar.value ? 'dev_pending' : 'no_launch'
  } finally {
    devSubmitting.value = false
  }
}

async function bootstrap(fromRetry = false) {
  const devOk = await probeDevLogin()

  if (!fromRetry) {
    const code = takeLaunchCode()
    if (code) storedLaunchCode.value = code
  }

  if (!storedLaunchCode.value) {
    state.value = devOk ? 'dev_pending' : 'no_launch'
    return
  }

  state.value = 'loading'
  loadError.value = ''
  relaunchFailed.value = false
  startLoadTimers()

  try {
    const s = await openSession(storedLaunchCode.value)
    clearLoadTimers()
    loadingTip.value = ''
    await applyOpenedSession(s)
  } catch (e) {
    clearLoadTimers()
    loadingTip.value = ''
    loadError.value = errorMessage(e)
    if (isSessionExpiredError(e)) {
      expire()
      return
    }
    if (isOrchestratorDownError(e)) {
      markOrchestratorDown(loadError.value)
      return
    }
    if (devOk) {
      state.value = 'dev_pending'
      return
    }
    expire()
  }
}

async function retryBootstrap() {
  await bootstrap(true)
}

async function onRelaunch() {
  if (relaunching.value) return
  relaunchFailed.value = false
  relaunching.value = true
  try {
    if (embedded) {
      await requestOaRelaunch(5000)
      return
    }
    window.location.reload()
  } catch {
    relaunchFailed.value = true
  } finally {
    relaunching.value = false
  }
}

onMounted(async () => {
  onResize = () => {
    if (window.innerWidth <= 768) sidebarCollapsed.value = true
  }
  window.addEventListener('resize', onResize)
  // 走 request() 的接口统一 401 → 会话失效；上传用裸 fetch 仍靠各处显式处理
  setUnauthenticatedHandler(() => expire())
  await bootstrap()
})

onBeforeUnmount(() => {
  setUnauthenticatedHandler(null)
  if (onResize) window.removeEventListener('resize', onResize)
  clearLoadTimers()
  clearSessionRefresh()
  pollTimers.forEach((t) => window.clearTimeout(t))
  abortEveryThread()
  liveAdapter.dispose()
  mockAdapter.dispose()
})

function setThreadSending(threadId: string, active: boolean) {
  if (!threadId) return
  const next = { ...sendingThreadIds.value }
  if (active) next[threadId] = true
  else delete next[threadId]
  sendingThreadIds.value = next
}

function stopThreadPolling(threadId: string) {
  const bucket = pollTimersByThread.get(threadId)
  if (!bucket) return
  for (const timer of bucket) {
    window.clearTimeout(timer)
    pollTimers.delete(timer)
  }
  pollTimersByThread.delete(threadId)
}

function abortEveryThread() {
  const ctrls = [...abortByThread.values()]
  abortByThread.clear()
  for (const ctrl of ctrls) ctrl.abort()
  for (const id of [...pollTimersByThread.keys()]) stopThreadPolling(id)
  sendingThreadIds.value = {}
  lastRunIdByThread.clear()
}

function dropThreadRun(threadId: string) {
  const ctrl = abortByThread.get(threadId)
  abortByThread.delete(threadId)
  ctrl?.abort()
  stopThreadPolling(threadId)
  setThreadSending(threadId, false)
  lastRunIdByThread.delete(threadId)
}

function parkActiveThreadView() {
  const id = activeConversationId.value
  if (id && lastRunId.value) lastRunIdByThread.set(id, lastRunId.value)
  currentTask.value = null
  lastRunId.value = ''
  liveAdapter.dispose()
  mockAdapter.dispose()
}

function unparkThreadView(id: string) {
  if (!id) return
  if (sendingThreadIds.value[id]) {
    lastRunId.value = lastRunIdByThread.get(id) || ''
    return
  }
  const saved = lastRunIdByThread.get(id) || ''
  const msgs = conversations.value.find((c) => c.id === id)?.messages ?? []
  lastRunId.value = saved || pickLastRunIdFromMessages(msgs)
}

/** 切回会话后按 lastRunId 回放任务检查器（完成/进行中均可）。 */
function restoreTaskInspectorForThread(id: string) {
  if (!id || activeConversationId.value !== id) return
  const runId = lastRunId.value || lastRunIdByThread.get(id) || ''
  if (!runId) return
  const status = sendingThreadIds.value[id] ? 'running' : 'completed'
  void syncLiveRunProgress(runId, status, id)
}

function pollRun(msg: ChatMessage, ownerThread: string, startedAt = Date.now()) {
  if (!ownerThread || !sendingThreadIds.value[ownerThread]) return
  if (!msg.runId || Date.now() - startedAt > poll.maxMs) {
    setThreadSending(ownerThread, false)
    return
  }
  const timer = window.setTimeout(async () => {
    pollTimers.delete(timer)
    pollTimersByThread.get(ownerThread)?.delete(timer)
    if (!sendingThreadIds.value[ownerThread]) return
    if (!hasTicket()) {
      setThreadSending(ownerThread, false)
      return
    }
    if (!conversations.value.some((c) => c.id === ownerThread)) {
      setThreadSending(ownerThread, false)
      return
    }
    try {
      const r = await getRun(msg.runId!)
      if (!sendingThreadIds.value[ownerThread]) return
      if (r.done && r.reply) {
        const liveId = msg.id
        patchMessagesForThread(ownerThread, (list) => {
          const target = list.find((item) => item.id === liveId)
          if (!target) return
          target.reply = r.reply!
          Object.assign(target, assistantDisplayFields(r.reply!.content), { thinkingActive: false })
          settleSubagentThinking(target)
        })
        const progressRunId = r.run_id || msg.runId!
        void syncLiveRunProgress(progressRunId, r.run_status || 'completed', ownerThread)
        rememberExport(r.reply, ownerThread)
        appendFollowupReplies(ownerThread, r.replies, r.reply, progressRunId)
        if (shouldMarkRunAttention(r.reply)) {
          noteRunFinished(ownerThread, r.reply!.type !== 'error')
        }
        setThreadSending(ownerThread, false)
        return
      }
      if (r.run_status && activeConversationId.value === ownerThread) {
        liveAdapter.syncFromRun(mapRunStatus(r.run_status))
      }
    } catch (e) {
      if ((e as { status?: number }).status === 401) {
        expire()
        return
      }
    }
    if (!sendingThreadIds.value[ownerThread]) return
    pollRun(msg, ownerThread, startedAt)
  }, poll.intervalMs)
  pollTimers.add(timer)
  let bucket = pollTimersByThread.get(ownerThread)
  if (!bucket) {
    bucket = new Set()
    pollTimersByThread.set(ownerThread, bucket)
  }
  bucket.add(timer)
}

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

function patchMessages(mutator: (list: ChatMessage[]) => void) {
  patchMessagesForThread(activeConversationId.value, mutator)
}

/** 主回复正文开始或本轮结束时，子 Agent 思考块退出进行中。 */
function settleSubagentThinking(m: ChatMessage) {
  const blocks = m.subagentThinking
  if (!blocks) return
  for (const block of blocks) block.active = false
}

function isUploadCancel(signal: AbortSignal, error?: unknown): boolean {
  if (signal.aborted) return true
  const name = (error as { name?: string } | undefined)?.name
  return name === 'AbortError' || name === 'StreamAbortedError'
}

function clearSentDraft(pending: PendingAttachment[], ownerThread: string) {
  if (activeConversationId.value === ownerThread) input.value = ''
  const sent = new Set(pending.map((item) => item.id))
  // 图片 previewUrl 交给对话区消息继续展示，不在此处 revoke
  attachments.value = attachments.value.filter((item) => !sent.has(item.id))
}

async function send(text?: string) {
  const message = (text ?? input.value).trim()
  const pending = attachments.value.slice()
  if (!hasTicket()) return
  ensureActiveThread()
  const ownerThread = activeConversationId.value
  if (!ownerThread) return
  if (sendingThreadIds.value[ownerThread]) {
    ElMessage.info(pending.length ? '正在上传附件，请稍候' : '正在发送，请稍候')
    return
  }
  if (!canSendMessage(message, pending.length, false)) return

  setThreadSending(ownerThread, true)
  // 本轮 run 还没有 id，切走时不要把上一轮 run 当成当前任务
  lastRunIdByThread.delete(ownerThread)
  if (activeConversationId.value === ownerThread) lastRunId.value = ''
  const ctrl = new AbortController()
  abortByThread.set(ownerThread, ctrl)
  const signal = ctrl.signal
  let handoffToPoll = false
  try {
    // 仅当用户点选「附带当前页」时抓取一次；失败可继续发纯文本
    let wireMessage = message
    let pageAttached = false
    let attachedLabel = ''
    const shouldAttach = pendingPageAttach.value && !!message
    if (shouldAttach) {
      try {
        const snapshot = await requestPageSnapshot()
        wireMessage = composeWireMessage(message, snapshot)
        pageAttached = true
        attachedLabel = formatPageAttachLabel(snapshot.page?.menuPath, snapshot.page?.title)
      } catch (e) {
        ElMessage.warning(`未能附带当前页：${errorMessage(e)}，将仅发送文字`)
      }
      pendingPageAttach.value = false
      pageAttachLabel.value = ''
    }

    let attachmentIds: string[] = []
    if (pending.length) {
      const files = pending.map((a) => a.file).filter((f): f is File => f instanceof File)
      if (files.length !== pending.length) {
        ElMessage.error('有附件缺少本地文件，请重新选择')
        return
      }
      try {
        const uploaded = await uploadAttachments(files, signal, async () => {
          // 与本次上传共用闸门：先钉回本轮会话，响应返回前其它 switch 会排队
          await switchThread(ownerThread)
          if (signal.aborted) throw new DOMException('已取消上传', 'AbortError')
        })
        if (isUploadCancel(signal)) return
        if (uploaded.length !== files.length || uploaded.some((item) => !item.file_id)) {
          throw new Error('附件上传结果不完整，请重试')
        }
        attachmentIds = uploaded.map((item) => item.file_id)
      } catch (e) {
        if (isUploadCancel(signal, e)) return
        if ((e as { status?: number }).status === 401) {
          expire()
          return
        }
        ElMessage.error(errorMessage(e))
        return
      }
    }
    if (isUploadCancel(signal)) return

    const atts = pending.map((a, i) => ({
      id: attachmentIds[i] || a.id,
      name: a.name,
      size: a.size,
      mime: a.mime,
      previewUrl: a.previewUrl,
    }))
    const now = Date.now()
    const liveId = uid('msg')
    clearSentDraft(pending, ownerThread)
    patchMessagesForThread(ownerThread, (list) => {
      if (atts.length) {
        list.push({
          id: uid('msg'),
          role: 'user',
          text: '',
          createdAt: now,
          attachments: atts,
        })
      }
      if (message) {
        list.push({
          id: uid('msg'),
          role: 'user',
          text: message,
          createdAt: now + (atts.length ? 1 : 0),
          pageAttached,
          pageAttachLabel: pageAttached ? attachedLabel : undefined,
        })
      }
      list.push({
        id: liveId,
        role: 'assistant',
        text: '',
        streaming: true,
        createdAt: now + 2,
      })
    })

    if (activeConversationId.value === ownerThread) {
      liveAdapter.startFromUserMessage(message || (atts[0]?.name ?? '附件'))
    }

    let streamRaw = ''
    const subagentRaw = new Map<string, string>()
    try {
      const r = await sendMessageStream(
        wireMessage,
        {
          onDelta: (piece) => {
            streamRaw += piece
            const display = assistantDisplayFields(streamRaw)
            patchMessagesForThread(ownerThread, (list) => {
              const m = list.find((x) => x.id === liveId)
              if (!m) return
              Object.assign(m, display)
              // 主回复出现正文后，子 Agent 思考不再标为进行中
              if (display.text) settleSubagentThinking(m)
            })
          },
          onSubagentDelta: (d) => {
            const raw = (subagentRaw.get(d.subagent_id) ?? '') + d.text
            subagentRaw.set(d.subagent_id, raw)
            const content = subagentThinkingText(raw)
            patchMessagesForThread(ownerThread, (list) => {
              const m = list.find((x) => x.id === liveId)
              if (!m) return
              const blocks = [...(m.subagentThinking ?? [])]
              const idx = blocks.findIndex((b) => b.id === d.subagent_id)
              const block = {
                id: d.subagent_id,
                type: d.type,
                label: d.label,
                content,
                // 主回复已有正文时保持结束态，避免后续增量把「思考中」又点亮
                active: !m.text,
              }
              if (idx >= 0) blocks[idx] = block
              else blocks.push(block)
              m.subagentThinking = blocks
            })
          },
          onProgress: (p) => {
            if (p.run_id) lastRunIdByThread.set(ownerThread, p.run_id)
            if (activeConversationId.value !== ownerThread) return
            if (p.run_id) lastRunId.value = p.run_id
            liveAdapter.applyProgress(p)
            const label = typeof p.current_label === 'string' ? p.current_label.trim() : ''
            if (label) {
              patchMessagesForThread(ownerThread, (list) => {
                const m = list.find((x) => x.id === liveId)
                if (!m || !m.streaming) return
                m.progressLabel = label
                if (p.run_id) m.runId = p.run_id
              })
            }
          },
        },
        signal,
        attachmentIds,
        async () => {
          // 与本次 fetch 共用闸门：先钉回 ownerThread，响应头返回前不允许其它操作改 session
          try {
            await switchThread(ownerThread)
          } catch (e) {
            const status = (e as { status?: number }).status
            if (status !== 401 && !signal.aborted) ElMessage.error(errorMessage(e))
            throw e
          }
          if (signal.aborted) throw new StreamAbortedError()
        },
      )
      const finalDisplay = assistantDisplayFields(r.reply.content)
      const streamDisplay = assistantDisplayFields(streamRaw)
      patchMessagesForThread(ownerThread, (list) => {
        const m = list.find((item) => item.id === liveId)
        if (!m) return
        Object.assign(m, {
          text: finalDisplay.text || streamDisplay.text,
          thinking: finalDisplay.thinking ?? streamDisplay.thinking,
          thinkingActive: false,
          reply: r.reply,
          runId: r.run_id,
          streaming: false,
          progressLabel: undefined,
        })
        settleSubagentThinking(m)
      })
      await syncLiveRunProgress(r.run_id, r.run_status, ownerThread)
      rememberExport(r.reply, ownerThread)
      appendFollowupReplies(ownerThread, r.replies, r.reply, r.run_id)
      if (r.reply.type === 'pending') {
        const ownerConv = conversations.value.find((c) => c.id === ownerThread)
        const last = ownerConv?.messages.find((item) => item.id === liveId)
        if (last?.runId) {
          handoffToPoll = true
          pollRun(last, ownerThread)
        }
      } else if (shouldMarkRunAttention(r.reply)) {
        noteRunFinished(ownerThread, r.reply.type !== 'error')
      }
      void loadThreads()
    } catch (e) {
      if (e instanceof StreamAbortedError) {
        patchMessagesForThread(ownerThread, (list) => {
          const m = list.find((x) => x.id === liveId)
          if (m) {
            m.streaming = false
            m.thinkingActive = false
            m.progressLabel = undefined
            settleSubagentThinking(m)
            if (!m.text && !m.thinking) m.text = '已停止生成'
            m.reply = { type: 'text', content: m.text, data: null }
          }
        })
        if (activeConversationId.value === ownerThread) liveAdapter.stop()
        return
      }
      const status = (e as { status?: number }).status
      if (status === 401) {
        expire()
        return
      }
      patchMessagesForThread(ownerThread, (list) => {
        const m = list.find((x) => x.id === liveId)
        if (m) {
          Object.assign(m, {
            text: errorMessage(e),
            reply: { type: 'error', content: errorMessage(e), data: null },
            streaming: false,
            thinkingActive: false,
            progressLabel: undefined,
          })
          settleSubagentThinking(m)
        }
      })
      if (activeConversationId.value === ownerThread) liveAdapter.syncFromRun('failed')
      noteRunFinished(ownerThread, false)
    }
  } finally {
    if (abortByThread.get(ownerThread) === ctrl) abortByThread.delete(ownerThread)
    if (!handoffToPoll) setThreadSending(ownerThread, false)
  }
}

function stop() {
  const id = activeConversationId.value
  if (!id) {
    liveAdapter.stop()
    return
  }
  const ctrl = abortByThread.get(id)
  if (ctrl) ctrl.abort()
  else {
    stopThreadPolling(id)
    setThreadSending(id, false)
  }
  liveAdapter.stop()
}

/** 静默清理已确认空白对话，防止堆积空会话。 */
async function discardEmptyConversation(id: string) {
  if (!id || id === activeConversationId.value) return
  if (sendingThreadIds.value[id]) return
  const c = conversations.value.find((x) => x.id === id)
  if (!isConfirmedEmptyConversation(c)) return
  try {
    await deleteThread(id)
  } catch (e) {
    const status = (e as { status?: number }).status
    if (status === 401) {
      expire()
      return
    }
    // 清理失败不打断主流程；下次再点新对话仍会复用/重试
    return
  }
  conversations.value = conversations.value.filter((x) => x.id !== id)
}

async function newChat() {
  const reusable = findReusableEmptyConversation(conversations.value, activeConversationId.value)
  if (reusable) {
    viewGen += 1
    loadingMessages.value = false
    input.value = ''
    parkActiveThreadView()
    activeNav.value = 'conversations'
    if (reusable.id === activeConversationId.value) {
      threadId.value = reusable.id
      unparkThreadView(reusable.id)
      if (sendingThreadIds.value[reusable.id] && lastRunId.value) {
        void syncLiveRunProgress(lastRunId.value, 'running', reusable.id)
      }
      return
    }
    await selectConversation(reusable.id)
    return
  }

  viewGen += 1
  loadingMessages.value = false
  try {
    // createThread 会改服务端 session 线程，与流式 POST 的钉线程排队
    const t = await withSessionGate(() => createThread())
    threadId.value = t.thread_id
    const c = convFromThread(t)
    c.historyLoaded = true
    conversations.value = [c, ...conversations.value.filter((x) => x.id !== t.thread_id)]
    parkActiveThreadView()
    activeConversationId.value = t.thread_id
    input.value = ''
    activeNav.value = 'conversations'
    ElMessage.success('已新建对话')
  } catch (e) {
    const status = (e as { status?: number }).status
    if (status === 401) {
      expire()
      return
    }
    ElMessage.error(errorMessage(e))
  }
}

async function selectConversation(id: string) {
  if (id === activeConversationId.value) return
  chatPreviewFile.value = null
  attentionById.value = clearThreadAttention(attentionById.value, id)
  const previousId = activeConversationId.value
  parkActiveThreadView()
  const gen = ++viewGen
  activeNav.value = 'conversations'
  activeConversationId.value = id
  unparkThreadView(id)
  const messagesP = loadMessagesForThread(id, gen)
  try {
    const sw = await withSessionGate(() => switchThread(id))
    if (gen !== viewGen) return
    threadId.value = sw.thread_id
  } catch (e) {
    if (gen !== viewGen) return
    activeConversationId.value = previousId
    unparkThreadView(previousId)
    loadingMessages.value = false
    const status = (e as { status?: number }).status
    if (status === 401) {
      expire()
      return
    }
    ElMessage.error(errorMessage(e))
    return
  }
  await messagesP
  if (gen !== viewGen) return
  // 切回后始终尝试恢复任务检查器（不仅限于仍在 sending 的会话）
  restoreTaskInspectorForThread(id)
  // 离开空白新对话时自动删除，避免空会话堆积；进行中的不删
  void discardEmptyConversation(previousId)
}

async function renameConversation(id: string, title: string) {
  const c = conversations.value.find((x) => x.id === id)
  if (!c) return
  const next = title.trim().slice(0, 40)
  if (!next) return
  try {
    const t = await patchThread(id, { title: next })
    c.title = (t.title ?? '').trim() || null
    c.updatedAt = Date.parse(t.updated_at) || Date.now()
  } catch (e) {
    const status = (e as { status?: number }).status
    if (status === 401) {
      expire()
      return
    }
    ElMessage.error(errorMessage(e))
  }
}

async function removeConversation(id: string) {
  const c = conversations.value.find((x) => x.id === id)
  if (!c) return
  try {
    await ElMessageBox.confirm(`确定删除「${threadDisplayTitle(c.title)}」？`, '删除会话', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    })
  } catch {
    return
  }
  try {
    await deleteThread(id)
  } catch (e) {
    const status = (e as { status?: number }).status
    if (status === 401) {
      expire()
      return
    }
    ElMessage.error(errorMessage(e))
    return
  }
  dropThreadRun(id)
  conversations.value = conversations.value.filter((x) => x.id !== id)
  if (activeConversationId.value === id) {
    currentTask.value = null
    lastRunId.value = ''
    liveAdapter.dispose()
    mockAdapter.dispose()
    if (conversations.value.length) await selectConversation(conversations.value[0].id)
    else await newChat()
    return
  }
  ElMessage.success('已删除')
}

function onNav(key: NavKey) {
  activeNav.value = key
  if (key === 'tasks') {
    inspectorOpen.value = true
    ElMessage.info('AI 任务详情见右侧任务检查器')
  } else if (key === 'documents' || key === 'conversations' || key === 'workspace') {
    // documents / conversations / 工作空间 已有完整面板
  } else {
    ElMessage.info('该模块接口尚未接入，当前为导航占位')
  }
}

async function onApprove(id: string) {
  try {
    await mockAdapter.approve(id)
    ElMessage.success('已批准（演示适配层，未调用真实审批 API）')
  } catch (e) {
    ElMessage.error(errorMessage(e))
  }
}

async function onReject(id: string) {
  try {
    await mockAdapter.reject(id)
    ElMessage.success('已拒绝（演示适配层）')
  } catch (e) {
    ElMessage.error(errorMessage(e))
  }
}

function onRegenerate(msg: ChatMessage) {
  const idx = messages.value.findIndex((m) => m.id === msg.id)
  if (idx <= 0) return
  for (let i = idx - 1; i >= 0; i--) {
    const prev = messages.value[i]
    if (prev?.role === 'user' && prev.text.trim()) {
      send(prev.text)
      return
    }
  }
}

function threadIdForMessage(msgId: string): string {
  const rows = conversations.value
  for (let i = 0; i < rows.length; i++) {
    const conv = rows[i]
    const msgs = conv?.messages ?? []
    for (let j = 0; j < msgs.length; j++) {
      if (msgs[j]?.id === msgId) return conv.id
    }
  }
  return ''
}

function onConfirmResolved(msg: ChatMessage, reply: Reply) {
  // 确认卡可能已经不在当前打开的会话里，按消息 id 找回所属线程再写
  const ownerThread = threadIdForMessage(msg.id) || activeConversationId.value
  if (!ownerThread) return
  const display = assistantDisplayFields(reply.content || '')
  patchMessagesForThread(ownerThread, (list) => {
    const m = list.find((item) => item.id === msg.id)
    if (!m) return
    Object.assign(m, {
      text: display.text || reply.content || m.text,
      thinking: display.thinking,
      thinkingActive: false,
      reply,
    })
    settleSubagentThinking(m)
  })
  // 确认卡落终态才 mark；仍待确认 / pending 不关 run
  if (shouldMarkRunAttention(reply)) {
    noteRunFinished(ownerThread, reply.type !== 'error')
  }
  const storedRun = lastRunIdByThread.get(ownerThread) || ''
  const runId = msg.runId || (activeConversationId.value === ownerThread ? lastRunId.value : storedRun)
  if (runId) void syncLiveRunProgress(runId, 'completed', ownerThread)
  else if (activeConversationId.value === ownerThread) liveAdapter.syncFromRun('completed')
}

async function submitConfirmation(msg: ChatMessage, kind: ConfirmDecision): Promise<Reply> {
  const ownerThread = threadIdForMessage(msg.id) || activeConversationId.value
  const data = msg.reply?.data
  const pending = data && typeof data === 'object' ? (data as ConfirmationPendingData) : null
  const taskId = pending?.task_id || ''
  const token = pending?.token || ''
  if (!taskId || !token) throw new Error('确认信息不完整，请重新发起')
  // 请求期间侧栏显示进行中；返回后按回复类型落到终态或再次待确认
  if (ownerThread) setThreadSending(ownerThread, true)
  try {
    const result = await decideConfirmation(taskId, token, kind)
    onConfirmResolved(msg, result.reply)
    return result.reply
  } finally {
    if (ownerThread) setThreadSending(ownerThread, false)
  }
}

provide(confirmSubmitKey, submitConfirmation)

watch(activeNav, (k) => {
  if (k === 'conversations') ensureActiveThread()
})

defineExpose({
  send,
  stop,
  input,
  sending,
  sendingThreadIds,
  attachments,
  messages,
  conversations,
  activeConversationId,
  threadId,
  onConfirmResolved,
  submitConfirmation,
})
</script>

<template>
  <div class="chat-root">
    <DevLoginBar
      v-if="showDevBar"
      v-model:oa="devOa"
      v-model:passphrase="devPassphrase"
      :display-name="displayName"
      :session-oa="sessionOa"
      :submitting="devSubmitting"
      @submit="onDevLoginSubmit"
    />

    <div v-if="state === 'loading'" class="center">
      <el-skeleton :rows="4" animated style="width: 360px" />
      <p v-if="loadingTip" class="load-tip">{{ loadingTip }}</p>
    </div>

    <el-result
      v-else-if="state === 'dev_pending'"
      icon="info"
      title="开发登录"
      sub-title="请在上方填写 OA 号与开发口令后进入。正式环境请从 OA 打开智能助手。"
    />

    <el-result
      v-else-if="state === 'no_launch'"
      icon="info"
      title="请从 OA 进入"
      sub-title="东审财税 AI 智能工作台仅支持从 OA 系统内打开，以确认你的身份。请关闭本页，在 OA 中打开「智能助手」。"
    />

    <el-result v-else-if="state === 'orchestrator_down'" icon="error" title="暂时无法连接" :sub-title="loadError">
      <template #extra>
        <el-button type="primary" @click="retryBootstrap">重试</el-button>
        <el-button @click="backToOa">回 OA</el-button>
      </template>
    </el-result>

    <el-result
      v-else-if="state === 'expired'"
      icon="warning"
      title="会话已失效"
      :sub-title="
        relaunchFailed
          ? '未能从 OA 重新进入，请返回 OA 后再次打开智能助手。'
          : loadError || '登录状态已过期，请重新从 OA 进入。'
      "
    >
      <template #extra>
        <el-button type="primary" :loading="relaunching" @click="onRelaunch">重新进入</el-button>
        <el-button v-if="relaunchFailed || embedded" @click="backToOa">回 OA</el-button>
      </template>
    </el-result>

    <AppLayout
      v-else
      :embedded="embedded"
      :display-name="displayName"
      :session-title="sessionTitle"
      :sidebar-collapsed="sidebarCollapsed"
      :inspector-open="inspectorOpen"
      :rail-mode="railMode"
      :preview-file="chatPreviewFile"
      :active-nav="activeNav"
      :conversations="conversations"
      :active-conversation-id="activeConversationId"
      :run-status-by-id="runStatusById"
      :attention-by-id="attentionById"
      :threads-loading-more="threadsLoadingMore"
      :threads-has-more="threadsHasMore"
      :messages="messages"
      :sending="sending"
      :history-loading="loadingMessages"
      :examples="examples"
      :skill-names="skillNames"
      :chat-enabled="chatEnabled"
      :input="input"
      :max-chars="maxChars"
      :attachments="attachments"
      :task="currentTask"
      :thread-id="threadId"
      :placeholder="placeholder"
      :memory-open="memoryOpen"
      :page-agent-available="pageAgentAvailable"
      :pending-page-attach="pendingPageAttach"
      :page-attach-label="pageAttachLabel"
      @update:sidebar-collapsed="sidebarCollapsed = $event"
      @update:memory-open="memoryOpen = $event"
      @open-memory="memoryOpen = true"
      @update:inspector-open="inspectorOpen = $event"
      @update:rail-mode="railMode = $event"
      @preview-file="openChatPreview"
      @update:active-nav="onNav"
      @update:input="input = $event"
      @update:attachments="attachments = $event"
      @new-chat="newChat"
      @select="selectConversation"
      @rename="renameConversation"
      @remove="removeConversation"
      @load-more-threads="loadMoreThreads"
      @send="send()"
      @stop="stop"
      @example="send"
      @regenerate="onRegenerate"
      @confirm-resolved="onConfirmResolved"
      @toggle-page-attach="togglePageAttach"
      @approve="onApprove"
      @reject="onReject"
    />
  </div>
</template>

<style scoped>
.chat-root {
  height: 100%;
  min-height: 100vh;
  background: var(--ds-page);
}
.center {
  height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
}
.load-tip {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 14px;
}
.chat-root :deep(.el-result) {
  padding-top: 12vh;
}
</style>
