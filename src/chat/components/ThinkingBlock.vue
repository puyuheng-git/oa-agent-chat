<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowRight } from '@element-plus/icons-vue'

const props = defineProps<{
  content: string
  /** 流式中思考段未闭合 */
  active?: boolean
  streaming?: boolean
  /** 有标题时替代默认文案；进行中追加「思考中」 */
  title?: string
}>()

/** 默认收起为单行；用户可展开多行。 */
const expanded = ref(false)
const bodyEl = ref<HTMLElement | null>(null)

watch(
  () => props.active,
  (active, wasActive) => {
    if (!active && wasActive) expanded.value = false
  },
)

const label = computed(() => {
  if (props.title) return props.active ? `${props.title} · 思考中` : props.title
  return props.active ? '正在思考' : '思考过程'
})

/** 未展开时展示最新一行（非空）。 */
const preview = computed(() => {
  const lines = (props.content || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  return lines.length ? lines[lines.length - 1] : ''
})

async function scrollToLatest() {
  await nextTick()
  const el = bodyEl.value
  if (!el) return
  el.scrollTop = el.scrollHeight
}

function toggle() {
  expanded.value = !expanded.value
  if (expanded.value) void scrollToLatest()
}

watch(
  () => [expanded.value, props.content] as const,
  ([open]) => {
    if (open) void scrollToLatest()
  },
)
</script>

<template>
  <div class="think" :class="{ active: active, open: expanded }">
    <button
      type="button"
      class="think-head"
      :aria-expanded="expanded"
      @click="toggle"
    >
      <span class="think-mark" aria-hidden="true">
        <span v-if="active" class="think-pulse">
          <span class="dot" />
          <span class="dot" />
          <span class="dot" />
        </span>
        <span v-else class="think-orb" />
      </span>
      <span class="think-label">{{ label }}</span>
      <span v-if="!expanded && preview" class="think-preview">{{ preview }}</span>
      <el-icon class="think-chevron" :class="{ open: expanded }">
        <ArrowRight />
      </el-icon>
    </button>

    <div v-show="expanded" class="think-panel">
      <div ref="bodyEl" class="think-body">
        {{ content }}<span v-if="active && streaming" class="cursor">▍</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.think {
  margin: 0 0 12px;
  max-width: 100%;
}
.think-head {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: none;
  background: transparent;
  padding: 4px 2px;
  margin: 0;
  border-radius: 6px;
  cursor: pointer;
  color: var(--ds-muted);
  font-size: 12px;
  line-height: 1.4;
  max-width: 100%;
  text-align: left;
}
.think-head:hover {
  color: var(--ds-brand);
}
.think-head:hover .think-preview {
  color: var(--ds-body);
}
.think-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}
.think-orb {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ds-brand);
  opacity: 0.65;
}
.think-pulse {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.think-pulse .dot {
  width: 3.5px;
  height: 3.5px;
  border-radius: 50%;
  background: var(--ds-brand);
  opacity: 0.45;
  animation: think-bounce 1.15s ease-in-out infinite;
}
.think-pulse .dot:nth-child(2) {
  animation-delay: 0.14s;
}
.think-pulse .dot:nth-child(3) {
  animation-delay: 0.28s;
}
.think-label {
  font-weight: 600;
  letter-spacing: 0.01em;
  flex-shrink: 0;
  color: inherit;
}
.think.active .think-label {
  color: var(--ds-brand-deep);
}
.think-preview {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--ds-muted);
  font-weight: 400;
  opacity: 0.9;
}
.think-chevron {
  font-size: 11px;
  transition: transform 0.18s var(--ds-ease);
  color: inherit;
  flex-shrink: 0;
  margin-left: auto;
  opacity: 0.7;
}
.think-chevron.open {
  transform: rotate(90deg);
}
.think-panel {
  margin: 2px 0 0;
  padding: 0 0 0 24px;
  border-left: 1.5px solid var(--ds-line-strong);
  margin-left: 7px;
}
.think.active .think-panel {
  border-left-color: rgba(0, 138, 231, 0.35);
}
.think-body {
  margin: 0;
  padding: 2px 0 4px 10px;
  color: var(--ds-muted);
  font-size: 12.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: min(280px, 42vh);
  overflow-y: auto;
  font-family: ui-sans-serif, var(--ds-font);
}
.cursor {
  color: var(--ds-brand);
  animation: blink 1s steps(2) infinite;
}
@keyframes think-bounce {
  0%,
  80%,
  100% {
    transform: translateY(0);
    opacity: 0.35;
  }
  40% {
    transform: translateY(-2px);
    opacity: 1;
  }
}
@keyframes blink {
  50% {
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .think-pulse .dot,
  .cursor {
    animation: none;
  }
  .think-chevron {
    transition: none;
  }
}
</style>
