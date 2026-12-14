<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowDown, Stamp } from '@element-plus/icons-vue'
import { ASSISTANT_AVATAR_ALT, ASSISTANT_AVATAR_URL } from '../../shared/branding'
import UserMessage from './UserMessage.vue'
import AssistantMessage from './AssistantMessage.vue'
import WelcomeScreen from './WelcomeScreen.vue'
import TurnNavRail from './TurnNavRail.vue'
import type { Reply } from '../api'
import type { PreviewFile } from '../preview-file'
import type { ChatMessage } from '../types'

const TURN_RAIL_MIN = 3
const PREVIEW_MAX = 24
const NEAR_BOTTOM_PX = 96

type TurnNavItem = {
  id: string
  index: number
  preview: string
}

const props = defineProps<{
  messages: ChatMessage[]
  sending: boolean
  loading?: boolean
  displayName: string
  examples: string[]
  skillNames: string[]
  chatEnabled: boolean
}>()

const emit = defineEmits<{
  example: [text: string]
  'skill-prompt': [name: string]
  'edit-user': [msg: ChatMessage]
  regenerate: [msg: ChatMessage]
  confirmResolved: [msg: ChatMessage, reply: Reply]
  'preview-file': [f: PreviewFile]
}>()

const listEl = ref<HTMLElement | null>(null)
const activeTurnId = ref<string | null>(null)
const stickToBottom = ref(true)
const showJumpBottom = ref(false)
let turnObserver: IntersectionObserver | null = null
let suppressAutoScrollUntil = 0

function turnPreview(m: ChatMessage): string {
  const text = (m.text || '').replace(/\s+/g, ' ').trim()
  if (text) {
    return text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX)}…` : text
  }
  if (m.attachments?.length) {
    const name = m.attachments[0]?.name?.trim()
    return name || '附件'
  }
  if (m.pageAttached) return '附带页面'
  return '（空消息）'
}

const userTurns = computed<TurnNavItem[]>(() =>
  props.messages
    .filter((m) => m.role === 'user')
    .map((m, i) => ({
      id: m.id,
      index: i + 1,
      preview: turnPreview(m),
    })),
)

const showTurnRail = computed(() => userTurns.value.length >= TURN_RAIL_MIN)

const pendingConfirmId = computed(() => {
  for (let i = props.messages.length - 1; i >= 0; i--) {
    const m = props.messages[i]
    if (m?.role === 'assistant' && m.reply?.type === 'confirmation_pending') return m.id
  }
  return ''
})

function measureNearBottom() {
  const el = listEl.value
  if (!el) return true
  return el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX
}

function onListScroll() {
  const near = measureNearBottom()
  stickToBottom.value = near
  showJumpBottom.value = !near && props.messages.length > 0
}

async function scrollToBottom(smooth = true, force = false) {
  if (!force && Date.now() < suppressAutoScrollUntil) return
  if (!force && !stickToBottom.value) return
  await nextTick()
  listEl.value?.scrollTo({ top: listEl.value.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  stickToBottom.value = true
  showJumpBottom.value = false
}

function jumpToBottom() {
  stickToBottom.value = true
  void scrollToBottom(true, true)
}

function disconnectTurnObserver() {
  turnObserver?.disconnect()
  turnObserver = null
}

async function setupTurnObserver() {
  disconnectTurnObserver()
  await nextTick()
  const root = listEl.value
  if (!root || !showTurnRail.value) {
    activeTurnId.value = null
    return
  }
  const anchors = Array.from(root.querySelectorAll<HTMLElement>('[data-msg-role="user"]'))
  if (!anchors.length) {
    activeTurnId.value = null
    return
  }
  if (!activeTurnId.value || !userTurns.value.some((t) => t.id === activeTurnId.value)) {
    activeTurnId.value = userTurns.value[userTurns.value.length - 1]?.id ?? null
  }
  turnObserver = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
      const top = visible[0]?.target as HTMLElement | undefined
      if (top?.dataset.msgId) activeTurnId.value = top.dataset.msgId
    },
    {
      root,
      rootMargin: '-8% 0px -58% 0px',
      threshold: [0, 0.2, 0.5, 1],
    },
  )
  for (const el of anchors) turnObserver.observe(el)
}

async function scrollToTurn(id: string) {
  const root = listEl.value
  if (!root) return
  const el = root.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(id)}"]`)
  if (!el) return
  activeTurnId.value = id
  stickToBottom.value = false
  suppressAutoScrollUntil = Date.now() + 900
  el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  showJumpBottom.value = true
}

function jumpToConfirm() {
  if (!pendingConfirmId.value) return
  void scrollToTurn(pendingConfirmId.value)
}

watch(
  () => {
    const last = props.messages[props.messages.length - 1]
    const subagent = last?.subagentThinking
    const subagentKey = subagent?.map((b) => `${b.active ? 1 : 0}:${b.content}`).join('\n') ?? ''
    return [
      props.messages.length,
      last?.id,
      last?.text,
      last?.thinking,
      last?.thinkingActive,
      last?.progressLabel,
      subagentKey,
      props.sending,
    ] as const
  },
  (next, prev) => {
    const appended = !!prev && next[0] === prev[0] + 1
    const streamed =
      !!prev &&
      next[1] === prev[1] &&
      (next[2] !== prev[2] || next[3] !== prev[3] || next[4] !== prev[4] || next[5] !== prev[5])
    if (appended) stickToBottom.value = true
    void scrollToBottom(appended || streamed || !!next[6])
  },
)

watch(
  () =>
    props.messages
      .filter((m) => m.role === 'user')
      .map((m) => m.id)
      .join('|'),
  () => {
    void setupTurnObserver()
  },
)

onMounted(() => {
  stickToBottom.value = true
  void scrollToBottom(false, true)
  void setupTurnObserver()
})

onBeforeUnmount(() => {
  disconnectTurnObserver()
})

defineExpose({ scrollToBottom, scrollToTurn, jumpToBottom })
</script>

<template>
  <div class="list-shell">
    <TurnNavRail
      v-if="showTurnRail"
      :turns="userTurns"
      :active-id="activeTurnId"
      @select="scrollToTurn"
    />
    <button
      v-if="pendingConfirmId"
      type="button"
      class="confirm-jump"
      @click="jumpToConfirm"
    >
      <el-icon :size="14"><Stamp /></el-icon>
      有待确认操作，点击查看
    </button>
    <main ref="listEl" class="messages" @scroll.passive="onListScroll">
      <div class="column" :class="{ 'with-rail': showTurnRail }">
        <p v-if="loading && !messages.length" class="opening">正在打开会话…</p>
        <WelcomeScreen
          v-else-if="!messages.length"
          :display-name="displayName"
          :examples="examples"
          :skill-names="skillNames"
          :chat-enabled="chatEnabled"
          @example="emit('example', $event)"
          @skill-prompt="emit('skill-prompt', $event)"
        />

        <template v-else>
          <div
            v-for="m in messages"
            :key="m.id"
            class="msg-anchor"
            :data-msg-id="m.id"
            :data-msg-role="m.role"
          >
            <UserMessage
              v-if="m.role === 'user'"
              :message="m"
              @edit="emit('edit-user', m)"
              @preview-file="emit('preview-file', $event)"
            />
            <AssistantMessage
              v-else
              :message="m"
              @regenerate="emit('regenerate', m)"
              @confirm-resolved="emit('confirmResolved', m, $event)"
              @preview-file="emit('preview-file', $event)"
            />
          </div>

          <div v-if="sending && !messages[messages.length - 1]?.streaming" class="thinking">
            <div class="avatar" aria-hidden="true">
              <img :src="ASSISTANT_AVATAR_URL" :alt="ASSISTANT_AVATAR_ALT" width="28" height="28" />
            </div>
            <div class="dots" aria-label="正在理解"><span /><span /><span /></div>
            <span class="label">{{ messages[messages.length - 1]?.progressLabel || '正在理解你的需求…' }}</span>
          </div>
        </template>
      </div>
    </main>
    <button
      v-if="showJumpBottom"
      type="button"
      class="jump-bottom"
      aria-label="回到底部"
      @click="jumpToBottom"
    >
      <el-icon :size="16"><ArrowDown /></el-icon>
      回到底部
    </button>
  </div>
</template>

<style scoped>
.list-shell {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.messages {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 8px 20px 12px;
  scroll-padding-top: 12px;
}
.opening {
  margin: 24px 0;
  color: var(--ds-muted);
  font-size: 13px;
}
.column {
  max-width: var(--ds-chat-max);
  margin: 0 auto;
  width: 100%;
}
.column.with-rail {
  padding-left: 22px;
}
.msg-anchor {
  scroll-margin-top: 12px;
}
.confirm-jump {
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 6;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border: 1px solid #f9dbaf;
  border-radius: 999px;
  background: #fff7ed;
  color: #b54708;
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
  box-shadow: 0 4px 14px rgba(180, 83, 9, 0.12);
}
.confirm-jump:hover {
  background: #ffedd5;
}
.jump-bottom {
  position: absolute;
  right: 20px;
  bottom: 16px;
  z-index: 6;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--ds-line);
  border-radius: 999px;
  background: #fff;
  color: var(--ds-title);
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
  box-shadow: 0 6px 18px rgba(16, 32, 56, 0.12);
}
.jump-bottom:hover {
  border-color: rgba(0, 138, 231, 0.35);
  color: var(--ds-brand);
  background: var(--ds-brand-soft);
}
.thinking {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 4px 0 16px;
}
.avatar {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  overflow: hidden;
  background: #fff;
  flex-shrink: 0;
}
.avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.label {
  color: var(--ds-muted);
  font-size: 13px;
}
.dots {
  display: flex;
  gap: 4px;
}
.dots span {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--ds-brand);
  animation: bounce 1.2s ease-in-out infinite;
}
.dots span:nth-child(2) {
  animation-delay: 0.15s;
}
.dots span:nth-child(3) {
  animation-delay: 0.3s;
}
@keyframes bounce {
  0%,
  80%,
  100% {
    transform: translateY(0);
    opacity: 0.4;
  }
  40% {
    transform: translateY(-3px);
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .dots span {
    animation: none;
    opacity: 0.7;
  }
}
@media (max-width: 720px) {
  .column.with-rail {
    padding-left: 18px;
  }
  .jump-bottom {
    right: 12px;
    bottom: 12px;
  }
}
</style>
