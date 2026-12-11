<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'
import { ASSISTANT_AVATAR_ALT, ASSISTANT_AVATAR_URL } from '../../shared/branding'
import UserMessage from './UserMessage.vue'
import AssistantMessage from './AssistantMessage.vue'
import WelcomeScreen from './WelcomeScreen.vue'
import type { Reply } from '../api'
import type { PreviewFile } from '../preview-file'
import type { ChatMessage } from '../types'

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
  regenerate: [msg: ChatMessage]
  confirmResolved: [msg: ChatMessage, reply: Reply]
  'preview-file': [f: PreviewFile]
}>()

const listEl = ref<HTMLElement | null>(null)

async function scrollToBottom(smooth = true) {
  await nextTick()
  listEl.value?.scrollTo({ top: listEl.value.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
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
    void scrollToBottom(appended || streamed || next[6])
  },
)

onMounted(() => {
  void scrollToBottom(false)
})

defineExpose({ scrollToBottom })
</script>

<template>
  <main ref="listEl" class="messages">
    <div class="column">
      <p v-if="loading && !messages.length" class="opening">正在打开会话…</p>
      <WelcomeScreen
        v-else-if="!messages.length"
        :display-name="displayName"
        :examples="examples"
        :skill-names="skillNames"
        :chat-enabled="chatEnabled"
        @example="emit('example', $event)"
      />

      <template v-else>
        <template v-for="m in messages" :key="m.id">
          <UserMessage
            v-if="m.role === 'user'"
            :message="m"
            @preview-file="emit('preview-file', $event)"
          />
          <AssistantMessage
            v-else
            :message="m"
            @regenerate="emit('regenerate', m)"
            @confirm-resolved="emit('confirmResolved', m, $event)"
            @preview-file="emit('preview-file', $event)"
          />
        </template>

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
</template>

<style scoped>
.messages {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 8px 20px 12px;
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
</style>
