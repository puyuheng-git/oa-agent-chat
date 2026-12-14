<script setup lang="ts">
import { Menu, Monitor, Fold } from '@element-plus/icons-vue'
import AIBrainVisual from './AIBrainVisual.vue'
import type { DisplayMode } from '../types'

defineProps<{
  displayName: string
  sessionTitle?: string
  embedded?: boolean
  inspectorOpen: boolean
  sidebarCollapsed?: boolean
  displayMode?: DisplayMode
}>()

const emit = defineEmits<{
  'toggle-sidebar': []
  'toggle-inspector': []
  'open-memory': []
}>()
</script>

<template>
  <header :class="['header', { embedded, 'chat-only': displayMode === 'chat' }]">
    <div class="left">
      <button
        type="button"
        :class="['icon-btn', { 'mobile-only': displayMode !== 'chat' }]"
        aria-label="菜单"
        @click="emit('toggle-sidebar')"
      >
        <el-icon :size="20"><Menu /></el-icon>
      </button>
      <div class="brand-mark" title="东审财税 AI">
        <AIBrainVisual size="compact" />
      </div>
      <div class="titles">
        <strong class="session" :title="sessionTitle || '新会话'">{{ sessionTitle || '新会话' }}</strong>
        <span class="sub">东审财税 · {{ embedded ? 'OA 智能助手' : '对话工作区' }}</span>
      </div>
    </div>
    <div class="right">
      <button
        v-if="displayMode !== 'chat'"
        type="button"
        class="ghost-btn"
        :title="inspectorOpen ? '收起右侧任务进度' : '打开右侧任务进度、工具与生成文件'"
        @click="emit('toggle-inspector')"
      >
        <el-icon :size="16">
          <Fold v-if="inspectorOpen" />
          <Monitor v-else />
        </el-icon>
        <span>{{ inspectorOpen ? '收起进度' : '任务进度' }}</span>
      </button>
      <div v-if="!embedded" class="user" :title="displayName">
        <span class="avatar">{{ (displayName || '用').slice(0, 1) }}</span>
        <span class="name">{{ displayName || '员工' }}</span>
      </div>
      <span v-else class="embed-user" :title="displayName">{{ displayName || '员工' }}</span>
    </div>
  </header>
</template>

<style scoped>
.header {
  height: var(--ds-header-h);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  background: rgba(255, 255, 255, 0.62);
  border-bottom: 1px solid rgba(220, 230, 241, 0.75);
  flex-shrink: 0;
  z-index: 5;
  backdrop-filter: blur(14px) saturate(1.2);
  -webkit-backdrop-filter: blur(14px) saturate(1.2);
}
.brand-mark {
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border-radius: 8px;
  background: rgba(234, 245, 255, 0.9);
  border: 1px solid rgba(0, 138, 231, 0.12);
}
.header.embedded {
  height: 44px;
  padding: 0 12px;
}
.left,
.right {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.titles {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
  min-width: 0;
  gap: 2px;
}
.session {
  font-family: var(--ds-font-display);
  font-size: 14px;
  font-weight: 650;
  color: var(--ds-title);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: min(42vw, 360px);
}
.sub {
  font-size: 12px;
  color: var(--ds-muted);
}
.embedded .sub {
  font-size: 11px;
}
.icon-btn,
.ghost-btn {
  border: none;
  background: transparent;
  color: var(--ds-body);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s, color 0.15s;
}
.icon-btn {
  width: 34px;
  height: 34px;
  border-radius: 8px;
}
.ghost-btn {
  gap: 5px;
  height: 32px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--ds-line);
  background: #fff;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ds-title);
  transition: background 0.18s, color 0.18s, border-color 0.18s, transform 0.18s var(--ds-ease),
    box-shadow 0.18s;
}
.icon-btn:hover,
.ghost-btn:hover {
  background: var(--ds-brand-soft);
  color: var(--ds-brand);
  border-color: transparent;
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(0, 138, 231, 0.12);
}
.icon-btn:active,
.ghost-btn:active {
  transform: translateY(0);
}
.user {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 3px 8px 3px 3px;
  border-radius: 999px;
  background: var(--ds-page);
  border: 1px solid var(--ds-line);
}
.avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--ds-brand);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}
.name {
  font-size: 13px;
  color: var(--ds-title);
  max-width: 100px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-right: 2px;
  font-weight: 550;
}
.embed-user {
  max-width: 72px;
  font-size: 12px;
  color: var(--ds-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mobile-only {
  display: none;
}
@media (max-width: 768px) {
  .mobile-only {
    display: inline-flex;
  }
  .ghost-btn span {
    display: none;
  }
  .ghost-btn {
    width: 32px;
    padding: 0;
  }
  .session {
    max-width: 40vw;
  }
}
.header.chat-only .session {
  max-width: min(48vw, 420px);
}
</style>
