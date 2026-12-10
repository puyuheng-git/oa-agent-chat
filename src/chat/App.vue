<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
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
  type Reply,
  type SkillMenuItem,
} from './api'
import DevLoginBar from './components/DevLoginBar.vue'
import { LiveAgentAdapter, MockAgentAdapter, mapRunStatus } from './agent/adapter'
import { exportArtifact } from './delivery'
import { isOrchestratorDownError, isSessionExpiredError } from './bootstrap-errors'
import { backToOa, requestOaRelaunch } from './oa-relay'
import { composeWireMessage, probePageAgent, requestPageSnapshot } from './page-attach'
import AppLayout from './components/AppLayout.vue'
import { canSendMessage } from './components/files-from-clipboard'
import {
  findReusableEmptyConversation,
  isConfirmedEmptyConversation,
} from './empty-conversation'
import type {
  AgentTask,
  ChatMessage,
  LocalConversation,
  NavKey,
  PendingAttachment,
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
const sending = ref(false)
const attachments = ref<PendingAttachment[]>([])
/** OA 宿主是否加载了 page-agent.js */
const pageAgentAvailable = ref(false)
/** 用户已点选「附带当前页」，仅随下一次发送生效一次 */
const pendingPageAttach = ref(false)

const sidebarCollapsed = ref(typeof window !== 'undefined' ? window.innerWidth <= 768 : false)
const inspectorOpen = ref(typeof window !== 'undefined' ? window.innerWidth > 1100 : true)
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

const currentTask = ref<AgentTask | null>(null)
/** 最近一次真实 run_id，供打开检查器时回放进度。 */
const lastRunId = ref('')
let abortCtrl: AbortController | null = null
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

async function syncLiveRunProgress(runId: string, runStatus: string) {
  lastRunId.value = runId
  try {
    const snap = await getRunProgress(runId)
    if (snap) liveAdapter.applyProgress(snap)
    else liveAdapter.syncFromRun(runStatus)
  } catch {
    liveAdapter.syncFromRun(runStatus)
  }
}

watch(inspectorOpen, async (open) => {
  if (!open) return
  const runId = lastRunId.value
  if (!runId) return
  try {
    const snap = await getRunProgress(runId)
    if (snap) {
      liveAdapter.applyProgress(snap)
      return
    }
    const r = await getRun(runId)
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

function rememberExport(reply: Parameters<typeof exportArtifact>[0]) {
  const file = exportArtifact(reply)
  if (!file) return
  const task = currentTask.value
  if (!task || task.mock) return
  if (!task.artifacts.some((a) => a.exportTicket === file.exportTicket)) task.artifacts.push(file)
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

function mergeThreadList(items: ChatThreadItem[]) {
  const byId = new Map(conversations.value.map((c) => [c.id, c]))
  conversations.value = items.map((t) => {
    const prev = byId.get(t.thread_id)
    return prev
      ? {
          ...convFromThread(t),
          messages: prev.messages,
          historyLoaded: prev.historyLoaded,
        }
      : convFromThread(t)
  })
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
    const res = await listThreads(1, 50)
    mergeThreadList(res.items)
    // 服务端线程若不在列表（已删等），回落到列表首项，不要本地伪造空白会话
    if (threadId.value && !conversations.value.some((c) => c.id === threadId.value)) {
      threadId.value = conversations.value[0]?.id || ''
      activeConversationId.value = threadId.value
    }
  } catch (e) {
    ElMessage.error(errorMessage(e))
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
  const mapped = mapThreadMessages(items)
  const c = conversations.value.find((x) => x.id === id)
  if (c) {
    c.messages = mapped
    c.historyLoaded = true
  }
  if (activeConversationId.value !== id) return
  lastRunId.value = pickLastRunIdFromMessages(mapped)
  const lastFile = [...mapped].reverse().find((m) => exportArtifact(m.reply))
  const file = lastFile ? exportArtifact(lastFile.reply) : null
  if (!file) return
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
  abortCtrl?.abort()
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
  abortCtrl?.abort()
  abortCtrl = null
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
      const sw = await switchThread(preferred)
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
    return
  }
  try {
    pageAgentAvailable.value = await probePageAgent()
  } catch {
    pageAgentAvailable.value = false
  }
  if (!pageAgentAvailable.value) pendingPageAttach.value = false
}

function togglePageAttach() {
  if (!pageAgentAvailable.value) {
    ElMessage.warning('当前 OA 页未加载 page-agent.js，无法附带页面')
    return
  }
  pendingPageAttach.value = !pendingPageAttach.value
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
  abortCtrl?.abort()
  liveAdapter.dispose()
  mockAdapter.dispose()
})

function pollRun(msg: ChatMessage, startedAt = Date.now()) {
  if (!msg.runId || Date.now() - startedAt > poll.maxMs) return
  const timer = window.setTimeout(async () => {
    pollTimers.delete(timer)
    if (!hasTicket()) return
    try {
      const r = await getRun(msg.runId!)
      if (r.done && r.reply) {
        msg.reply = r.reply
        Object.assign(msg, assistantDisplayFields(r.reply.content), { thinkingActive: false })
        settleSubagentThinking(msg)
        const progressRunId = r.run_id || msg.runId!
        void syncLiveRunProgress(progressRunId, r.run_status || 'completed')
        rememberExport(r.reply)
        return
      }
      if (r.run_status) liveAdapter.syncFromRun(mapRunStatus(r.run_status))
    } catch (e) {
      if ((e as { status?: number }).status === 401) {
        expire()
        return
      }
    }
    pollRun(msg, startedAt)
  }, poll.intervalMs)
  pollTimers.add(timer)
}

function patchMessages(mutator: (list: ChatMessage[]) => void) {
  const list = [...messages.value]
  mutator(list)
  messages.value = list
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

function clearSentDraft(pending: PendingAttachment[]) {
  input.value = ''
  const sent = new Set(pending.map((item) => item.id))
  // 图片 previewUrl 交给对话区消息继续展示，不在此处 revoke
  attachments.value = attachments.value.filter((item) => !sent.has(item.id))
}

let sendInFlight = false

async function send(text?: string) {
  const message = (text ?? input.value).trim()
  const pending = attachments.value.slice()
  if (!hasTicket()) return
  if (sendInFlight || sending.value) {
    ElMessage.info(pending.length ? '正在上传附件，请稍候' : '正在发送，请稍候')
    return
  }
  if (!canSendMessage(message, pending.length, false)) return
  ensureActiveThread()

  sendInFlight = true
  sending.value = true
  abortCtrl = new AbortController()
  const signal = abortCtrl.signal
  try {
    // 仅当用户点选「附带当前页」时抓取一次；失败可继续发纯文本
    let wireMessage = message
    let pageAttached = false
    const shouldAttach = pendingPageAttach.value && !!message
    if (shouldAttach) {
      try {
        const snapshot = await requestPageSnapshot()
        wireMessage = composeWireMessage(message, snapshot)
        pageAttached = true
      } catch (e) {
        ElMessage.warning(`未能附带当前页：${errorMessage(e)}，将仅发送文字`)
      }
      pendingPageAttach.value = false
    }

    let attachmentIds: string[] = []
    if (pending.length) {
      const files = pending.map((a) => a.file).filter((f): f is File => f instanceof File)
      if (files.length !== pending.length) {
        ElMessage.error('有附件缺少本地文件，请重新选择')
        return
      }
      try {
        const uploaded = await uploadAttachments(files, signal)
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
    clearSentDraft(pending)
    patchMessages((list) => {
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

    liveAdapter.startFromUserMessage(message || (atts[0]?.name ?? '附件'))

    let streamRaw = ''
    const subagentRaw = new Map<string, string>()
    try {
      const r = await sendMessageStream(
        wireMessage,
        {
          onDelta: (piece) => {
            streamRaw += piece
            const display = assistantDisplayFields(streamRaw)
            patchMessages((list) => {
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
            patchMessages((list) => {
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
          onProgress: (p) => liveAdapter.applyProgress(p),
        },
        signal,
        attachmentIds,
      )
      const finalDisplay = assistantDisplayFields(r.reply.content)
      const streamDisplay = assistantDisplayFields(streamRaw)
      patchMessages((list) => {
        const m = list.find((item) => item.id === liveId)
        if (!m) return
        Object.assign(m, {
          text: finalDisplay.text || streamDisplay.text,
          thinking: finalDisplay.thinking ?? streamDisplay.thinking,
          thinkingActive: false,
          reply: r.reply,
          runId: r.run_id,
          streaming: false,
        })
        settleSubagentThinking(m)
      })
      await syncLiveRunProgress(r.run_id, r.run_status)
      rememberExport(r.reply)
      if (r.reply.type === 'pending') {
        const last = messages.value.find((item) => item.id === liveId)
        if (last) pollRun(last)
      }
      void loadThreads()
    } catch (e) {
      if (e instanceof StreamAbortedError) {
        patchMessages((list) => {
          const m = list.find((x) => x.id === liveId)
          if (m) {
            m.streaming = false
            m.thinkingActive = false
            settleSubagentThinking(m)
            if (!m.text && !m.thinking) m.text = '已停止生成'
            m.reply = { type: 'text', content: m.text, data: null }
          }
        })
        liveAdapter.stop()
        return
      }
      const status = (e as { status?: number }).status
      if (status === 401) {
        expire()
        return
      }
      patchMessages((list) => {
        const m = list.find((x) => x.id === liveId)
        if (m) {
          Object.assign(m, {
            text: errorMessage(e),
            reply: { type: 'error', content: errorMessage(e), data: null },
            streaming: false,
            thinkingActive: false,
          })
          settleSubagentThinking(m)
        }
      })
      liveAdapter.syncFromRun('failed')
    }
  } finally {
    sendInFlight = false
    sending.value = false
    abortCtrl = null
  }
}

function stop() {
  abortCtrl?.abort()
  liveAdapter.stop()
}

/** 静默清理已确认空白对话，防止堆积空会话。 */
async function discardEmptyConversation(id: string) {
  if (!id || id === activeConversationId.value) return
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
  if (sending.value) return

  const reusable = findReusableEmptyConversation(conversations.value, activeConversationId.value)
  if (reusable) {
    viewGen += 1
    loadingMessages.value = false
    input.value = ''
    currentTask.value = null
    lastRunId.value = ''
    liveAdapter.dispose()
    mockAdapter.dispose()
    activeNav.value = 'conversations'
    if (reusable.id === activeConversationId.value) {
      threadId.value = reusable.id
      return
    }
    await selectConversation(reusable.id)
    return
  }

  viewGen += 1
  loadingMessages.value = false
  try {
    const t = await createThread()
    threadId.value = t.thread_id
    const c = convFromThread(t)
    c.historyLoaded = true
    conversations.value = [c, ...conversations.value.filter((x) => x.id !== t.thread_id)]
    activeConversationId.value = t.thread_id
    input.value = ''
    currentTask.value = null
    lastRunId.value = ''
    liveAdapter.dispose()
    mockAdapter.dispose()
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
  if (id === activeConversationId.value || sending.value) return
  const previousId = activeConversationId.value
  const gen = ++viewGen
  activeNav.value = 'conversations'
  activeConversationId.value = id
  currentTask.value = null
  lastRunId.value = ''
  liveAdapter.dispose()
  mockAdapter.dispose()
  const messagesP = loadMessagesForThread(id, gen)
  try {
    const sw = await switchThread(id)
    if (gen !== viewGen) return
    threadId.value = sw.thread_id
  } catch (e) {
    if (gen !== viewGen) return
    activeConversationId.value = previousId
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
  // 离开空白新对话时自动删除，避免空会话堆积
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

function onConfirmResolved(msg: ChatMessage, reply: Reply) {
  const display = assistantDisplayFields(reply.content || '')
  patchMessages((list) => {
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
  const runId = msg.runId || lastRunId.value
  if (runId) void syncLiveRunProgress(runId, 'completed')
  else liveAdapter.syncFromRun('completed')
}

watch(activeNav, (k) => {
  if (k === 'conversations') ensureActiveThread()
})

defineExpose({
  send,
  stop,
  input,
  sending,
  attachments,
  messages,
  conversations,
  activeConversationId,
  threadId,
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
      :active-nav="activeNav"
      :conversations="conversations"
      :active-conversation-id="activeConversationId"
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
      @update:sidebar-collapsed="sidebarCollapsed = $event"
      @update:memory-open="memoryOpen = $event"
      @open-memory="memoryOpen = true"
      @update:inspector-open="inspectorOpen = $event"
      @update:active-nav="onNav"
      @update:input="input = $event"
      @update:attachments="attachments = $event"
      @new-chat="newChat"
      @select="selectConversation"
      @rename="renameConversation"
      @remove="removeConversation"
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
