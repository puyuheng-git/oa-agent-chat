<script setup lang="ts">
import AppHeader from './AppHeader.vue'
import ConversationSidebar from './ConversationSidebar.vue'
import ChatPanel from './ChatPanel.vue'
import DocumentsPanel from './DocumentsPanel.vue'
import SkillsPanel from './SkillsPanel.vue'
import RightRail from './RightRail.vue'
import type { PreviewFile } from '../preview-file'
import MemoryPanel from './MemoryPanel.vue'
import type { Reply } from '../api'
import type {
  AgentTask,
  ChatMessage,
  DisplayMode,
  LocalConversation,
  NavKey,
  PendingAttachment,
} from '../types'
import type { ThreadRunStatus } from '../thread-runs'
import type { ThreadAttention } from '../thread-attention'

const props = defineProps<{
  embedded: boolean
  displayName: string
  sessionTitle?: string
  displayMode?: DisplayMode
  sidebarCollapsed: boolean
  inspectorOpen: boolean
  railMode: 'task' | 'preview'
  previewFile: PreviewFile | null
  activeNav: NavKey
  conversations: LocalConversation[]
  activeConversationId: string
  runStatusById?: Record<string, ThreadRunStatus | undefined>
  attentionById?: Record<string, ThreadAttention>
  threadsLoadingMore?: boolean
  threadsHasMore?: boolean
  messages: ChatMessage[]
  sending: boolean
  historyLoading?: boolean
  examples: string[]
  skillNames: string[]
  chatEnabled: boolean
  input: string
  maxChars: number
  attachments: PendingAttachment[]
  task: AgentTask | null
  threadId?: string
  placeholder?: string
  memoryOpen: boolean
  pageAgentAvailable?: boolean
  pendingPageAttach?: boolean
  pageAttachLabel?: string
  editingMessageId?: string | null
}>()

const emit = defineEmits<{
  'update:sidebarCollapsed': [v: boolean]
  'update:inspectorOpen': [v: boolean]
  'update:railMode': [m: 'task' | 'preview']
  'update:activeNav': [k: NavKey]
  'update:input': [v: string]
  'update:attachments': [items: PendingAttachment[]]
  'new-chat': []
  select: [id: string]
  rename: [id: string, title: string]
  remove: [id: string]
  send: []
  stop: []
  example: [text: string]
  'skill-prompt': [name: string]
  'edit-user': [msg: ChatMessage]
  'cancel-edit': []
  regenerate: [msg: ChatMessage]
  confirmResolved: [msg: ChatMessage, reply: Reply]
  approve: [id: string]
  reject: [id: string]
  'preview-file': [f: PreviewFile]
  'update:memoryOpen': [v: boolean]
  'open-memory': []
  'toggle-page-attach': []
  'load-more-threads': []
}>()

const chatOnly = () => (props.displayMode ?? 'workbench') === 'chat'

function onSelectConversation(id: string) {
  emit('select', id)
  // 半屏下选完会话自动收起抽屉，避免挡住对话
  if (chatOnly()) emit('update:sidebarCollapsed', true)
}

function onNewChat() {
  emit('new-chat')
  if (chatOnly()) emit('update:sidebarCollapsed', true)
}
</script>

<template>
  <div
    :class="[
      'layout',
      {
        embedded,
        'inspector-open': inspectorOpen && !chatOnly(),
        'sidebar-collapsed': sidebarCollapsed,
        'chat-only': chatOnly(),
      },
    ]"
  >
    <div class="atmosphere" aria-hidden="true">
      <span class="blob blob-a" />
      <span class="blob blob-b" />
      <span class="blob blob-c" />
      <span class="grain" />
    </div>
    <ConversationSidebar
      v-if="!chatOnly() || !sidebarCollapsed"
      :collapsed="chatOnly() ? false : sidebarCollapsed"
      :active-nav="activeNav"
      :conversations="conversations"
      :active-conversation-id="activeConversationId"
      :run-status-by-id="runStatusById"
      :attention-by-id="attentionById"
      :threads-loading-more="threadsLoadingMore"
      :threads-has-more="threadsHasMore"
      @update:collapsed="emit('update:sidebarCollapsed', $event)"
      @update:activeNav="emit('update:activeNav', $event)"
      @new-chat="onNewChat"
      @select="onSelectConversation"
      @rename="(id, title) => emit('rename', id, title)"
      @remove="emit('remove', $event)"
      @open-memory="emit('open-memory')"
      @load-more-threads="emit('load-more-threads')"
    />

    <div class="main">
      <AppHeader
        :display-name="displayName"
        :session-title="sessionTitle"
        :embedded="embedded"
        :inspector-open="inspectorOpen"
        :sidebar-collapsed="sidebarCollapsed"
        :display-mode="displayMode || 'workbench'"
        @toggle-sidebar="emit('update:sidebarCollapsed', !sidebarCollapsed)"
        @toggle-inspector="emit('update:inspectorOpen', !inspectorOpen)"
        @open-memory="emit('open-memory')"
      />
      <div class="workspace">
        <DocumentsPanel v-if="activeNav === 'documents'" :active="activeNav === 'documents'" />
        <SkillsPanel v-else-if="activeNav === 'workspace'" :active="activeNav === 'workspace'" />
        <section v-else-if="activeNav === 'knowledge'" class="nav-placeholder">
          <h2>企业知识库</h2>
          <p>即将上线。上线后可在此检索制度、资料等企业知识。</p>
          <button type="button" class="back-chat" @click="emit('update:activeNav', 'conversations')">
            返回对话
          </button>
        </section>
        <template v-else>
          <ChatPanel
            :messages="messages"
            :sending="sending"
            :history-loading="historyLoading"
            :list-key="activeConversationId"
            :display-name="displayName"
            :examples="examples"
            :skill-names="skillNames"
            :chat-enabled="chatEnabled"
            :input="input"
            :max-chars="maxChars"
            :attachments="attachments"
            :placeholder="placeholder"
            :page-agent-available="pageAgentAvailable"
            :pending-page-attach="pendingPageAttach"
            :page-attach-label="pageAttachLabel"
            :editing-message-id="editingMessageId"
            @update:input="emit('update:input', $event)"
            @update:attachments="emit('update:attachments', $event)"
            @send="emit('send')"
            @stop="emit('stop')"
            @example="emit('example', $event)"
            @skill-prompt="emit('skill-prompt', $event)"
            @edit-user="emit('edit-user', $event)"
            @cancel-edit="emit('cancel-edit')"
            @regenerate="emit('regenerate', $event)"
            @confirm-resolved="(msg, reply) => emit('confirmResolved', msg, reply)"
            @toggle-page-attach="emit('toggle-page-attach')"
            @preview-file="emit('preview-file', $event)"
          />
          <RightRail
            v-if="!chatOnly()"
            :open="inspectorOpen"
            :mode="railMode"
            :task="task"
            :thread-id="threadId"
            :preview-file="previewFile"
            @update:open="emit('update:inspectorOpen', $event)"
            @update:mode="emit('update:railMode', $event)"
            @approve="emit('approve', $event)"
            @reject="emit('reject', $event)"
            @preview-file="emit('preview-file', $event)"
          />
        </template>
      </div>
    </div>

    <MemoryPanel :open="memoryOpen" @update:open="emit('update:memoryOpen', $event)" />

    <div
      v-if="!sidebarCollapsed"
      class="backdrop mobile-backdrop"
      :class="{ 'chat-backdrop': chatOnly() }"
      @click="emit('update:sidebarCollapsed', true)"
    />
  </div>
</template>

<style scoped>
.layout {
  position: relative;
  display: flex;
  height: 100vh;
  width: 100%;
  overflow: hidden;
  background: var(--ds-page);
  isolation: isolate;
}
.atmosphere {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  overflow: hidden;
}
.blob {
  position: absolute;
  border-radius: 50%;
  filter: blur(48px);
  opacity: 0.55;
  will-change: transform;
  animation: blob-drift 22s var(--ds-ease) infinite alternate;
}
.blob-a {
  width: min(62vw, 720px);
  height: min(42vw, 480px);
  top: -12%;
  left: 18%;
  background: radial-gradient(circle, rgba(0, 156, 240, 0.28) 0%, transparent 70%);
}
.blob-b {
  width: min(48vw, 560px);
  height: min(36vw, 420px);
  top: 8%;
  right: -8%;
  background: radial-gradient(circle, rgba(0, 95, 163, 0.16) 0%, transparent 68%);
  animation-duration: 28s;
  animation-delay: -6s;
}
.blob-c {
  width: min(40vw, 420px);
  height: min(40vw, 420px);
  bottom: -18%;
  left: 36%;
  background: radial-gradient(circle, rgba(120, 196, 255, 0.2) 0%, transparent 70%);
  animation-duration: 26s;
  animation-delay: -12s;
}
.grain {
  position: absolute;
  inset: 0;
  opacity: 0.035;
  background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
  background-size: 180px 180px;
  mix-blend-mode: multiply;
}
.main {
  position: relative;
  z-index: 1;
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
  animation: main-in 0.38s var(--ds-ease) both;
}
.nav-placeholder {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 32px 24px;
  text-align: center;
  background: transparent;
}
.nav-placeholder h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
  color: var(--ds-title);
}
.nav-placeholder p {
  margin: 0;
  max-width: 28em;
  font-size: 14px;
  line-height: 1.55;
  color: var(--ds-muted);
}
.back-chat {
  margin-top: 8px;
  height: 34px;
  padding: 0 14px;
  border: 1px solid var(--ds-line);
  border-radius: 8px;
  background: #fff;
  color: var(--ds-brand);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.back-chat:hover {
  border-color: rgba(0, 138, 231, 0.35);
  background: var(--ds-brand-soft);
}
.workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  position: relative;
}
.backdrop {
  display: none;
}

@keyframes main-in {
  from {
    opacity: 0;
    transform: translateX(8px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}
@keyframes blob-drift {
  from {
    transform: translate3d(0, 0, 0) scale(1);
  }
  to {
    transform: translate3d(28px, 36px, 0) scale(1.08);
  }
}

@media (max-width: 768px) {
  .mobile-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    background: rgba(16, 32, 56, 0.4);
    z-index: 45;
    animation: fade-backdrop 0.22s var(--ds-ease) both;
  }
}

/* 半屏：不占布局宽度；需要时以抽屉叠在对话上（与移动端同套路） */
.layout.chat-only :deep(.sidebar) {
  position: fixed;
  left: 0;
  top: 0;
  bottom: 0;
  z-index: 50;
  width: min(300px, 88vw) !important;
  transform: translateX(0);
  box-shadow: 12px 0 40px rgba(23, 43, 77, 0.28);
}
.layout.chat-only .chat-backdrop {
  display: block;
  position: fixed;
  inset: 0;
  background: rgba(16, 32, 56, 0.4);
  z-index: 45;
  animation: fade-backdrop 0.22s var(--ds-ease) both;
}

@keyframes fade-backdrop {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .main,
  .mobile-backdrop,
  .blob {
    animation: none;
  }
}
</style>
