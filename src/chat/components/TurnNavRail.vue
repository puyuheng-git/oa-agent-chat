<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'

type TurnNavItem = {
  id: string
  index: number
  preview: string
}

const props = defineProps<{
  turns: TurnNavItem[]
  activeId?: string | null
}>()

const emit = defineEmits<{
  select: [id: string]
}>()

const hoveredId = ref<string | null>(null)
const tipStyle = ref<Record<string, string>>({})
const itemEls = new Map<string, HTMLElement>()

const countLabel = computed(() => `${props.turns.length}`)
const hoveredTurn = computed(() => props.turns.find((t) => t.id === hoveredId.value) ?? null)

function setItemEl(id: string, el: unknown) {
  if (el instanceof HTMLElement) itemEls.set(id, el)
  else itemEls.delete(id)
}

function placeTip(id: string | null) {
  if (!id) {
    tipStyle.value = {}
    return
  }
  const el = itemEls.get(id)
  if (!el) return
  const rect = el.getBoundingClientRect()
  tipStyle.value = {
    top: `${Math.round(rect.top + rect.height / 2)}px`,
    left: `${Math.round(rect.right + 10)}px`,
  }
}

async function onHover(id: string | null) {
  hoveredId.value = id
  await nextTick()
  placeTip(id)
}

function onSelect(id: string) {
  emit('select', id)
}

function onScrollOrResize() {
  if (hoveredId.value) placeTip(hoveredId.value)
}

watch(hoveredId, (id) => {
  placeTip(id)
})

if (typeof window !== 'undefined') {
  window.addEventListener('scroll', onScrollOrResize, true)
  window.addEventListener('resize', onScrollOrResize)
}

onBeforeUnmount(() => {
  window.removeEventListener('scroll', onScrollOrResize, true)
  window.removeEventListener('resize', onScrollOrResize)
})
</script>

<template>
  <nav class="rail" :aria-label="`对话记录，共 ${turns.length} 轮`">
    <div class="rail-head" :title="`本会话共 ${turns.length} 轮对话`">
      <span class="rail-count">{{ countLabel }}</span>
    </div>
    <div class="rail-track" aria-hidden="true" />
    <ol class="rail-list">
      <li
        v-for="t in turns"
        :key="t.id"
        :ref="(el) => setItemEl(t.id, el)"
        class="rail-item"
        :class="{
          active: t.id === activeId,
          hovered: t.id === hoveredId,
        }"
        @mouseenter="onHover(t.id)"
        @mouseleave="onHover(null)"
        @focusin="onHover(t.id)"
        @focusout="onHover(null)"
      >
        <button
          type="button"
          class="rail-dot"
          :aria-label="`第 ${t.index} 轮：${t.preview}`"
          :aria-current="t.id === activeId ? 'true' : undefined"
          @click="onSelect(t.id)"
        >
          <span class="dot-core" />
          <span class="dot-index">{{ t.index }}</span>
        </button>
      </li>
    </ol>

    <Teleport to="body">
      <div
        v-if="hoveredTurn"
        class="rail-tip"
        role="tooltip"
        :style="tipStyle"
      >
        <span class="tip-label">第 {{ hoveredTurn.index }} 轮</span>
        <span class="tip-preview">{{ hoveredTurn.preview }}</span>
      </div>
    </Teleport>
  </nav>
</template>

<style scoped>
.rail {
  position: absolute;
  left: 6px;
  top: 50%;
  transform: translateY(-50%);
  z-index: 6;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  max-height: min(48vh, 360px);
  padding: 8px 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.92);
  border: 1px solid rgba(230, 237, 245, 0.95);
  box-shadow: 0 4px 14px rgba(23, 43, 77, 0.08);
  backdrop-filter: blur(10px);
  animation: rail-in 0.35s var(--ds-ease) both;
  pointer-events: auto;
  overflow: visible;
}

.rail-head {
  flex-shrink: 0;
  position: relative;
  z-index: 2;
}

.rail-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 16px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--ds-brand-soft);
  color: var(--ds-brand-deep);
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  transition: transform 0.22s var(--ds-ease-spring), background 0.2s ease;
}

.rail:hover .rail-count {
  transform: scale(1.08);
  background: #d9efff;
}

.rail-track {
  position: absolute;
  top: 30px;
  bottom: 10px;
  left: 50%;
  width: 1px;
  transform: translateX(-50%);
  border-radius: 999px;
  background: rgba(0, 138, 231, 0.22);
  pointer-events: none;
}

.rail-list {
  position: relative;
  z-index: 1;
  list-style: none;
  margin: 0;
  padding: 2px 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  overflow: visible;
  max-height: none;
}

.rail-item {
  position: relative;
  width: 16px;
  height: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: visible;
}

.rail-dot {
  position: relative;
  width: 16px;
  height: 16px;
  border: none;
  padding: 0;
  border-radius: 50%;
  background: transparent;
  cursor: pointer;
  display: grid;
  place-items: center;
  transition: transform 0.24s var(--ds-ease-spring);
  overflow: visible;
}

.dot-core {
  position: absolute;
  inset: 4px;
  border-radius: 50%;
  background: #b7c8da;
  border: 1.5px solid #fff;
  box-shadow: 0 0 0 0 rgba(0, 138, 231, 0);
  transition:
    inset 0.24s var(--ds-ease-spring),
    background 0.18s ease,
    box-shadow 0.28s ease;
}

.dot-index {
  position: relative;
  z-index: 1;
  font-size: 9px;
  font-weight: 700;
  color: transparent;
  transform: scale(0.5);
  opacity: 0;
  transition:
    opacity 0.16s ease,
    transform 0.24s var(--ds-ease-spring),
    color 0.16s ease;
  pointer-events: none;
}

.rail-item:hover .rail-dot,
.rail-item.hovered .rail-dot {
  transform: scale(1.35);
  z-index: 3;
}

.rail-item:hover .dot-core,
.rail-item.hovered .dot-core {
  inset: 0;
  background: var(--ds-brand);
  border-color: #fff;
  box-shadow: 0 3px 10px rgba(0, 138, 231, 0.38);
}

.rail-item:hover .dot-index,
.rail-item.hovered .dot-index {
  opacity: 1;
  color: #fff;
  transform: scale(1);
}

.rail-item.active .dot-core {
  inset: 2px;
  background: var(--ds-brand);
  border-color: #fff;
  box-shadow: 0 0 0 2px rgba(0, 138, 231, 0.2);
  animation: active-pulse 1.8s ease-in-out infinite;
}

.rail-item.active:hover .dot-core,
.rail-item.active.hovered .dot-core {
  inset: 0;
  animation: none;
}

.rail-item.active .dot-index {
  opacity: 1;
  color: #fff;
  transform: scale(0.85);
  font-size: 8px;
}

.rail-item.active:hover .dot-index,
.rail-item.active.hovered .dot-index {
  transform: scale(1);
  font-size: 9px;
}

@keyframes rail-in {
  from {
    opacity: 0;
    transform: translateY(-50%) translateX(-6px);
  }
  to {
    opacity: 1;
    transform: translateY(-50%) translateX(0);
  }
}

@keyframes active-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 2px rgba(0, 138, 231, 0.16);
  }
  50% {
    box-shadow: 0 0 0 3px rgba(0, 138, 231, 0.28);
  }
}

@media (prefers-reduced-motion: reduce) {
  .rail,
  .rail-count,
  .rail-dot,
  .dot-core,
  .dot-index {
    animation: none;
    transition: none;
  }
  .rail-item.active .dot-core {
    animation: none;
  }
}

@media (max-width: 720px) {
  .rail {
    left: 2px;
  }
}
</style>

<style>
/* Teleport 到 body，不能走 scoped */
.rail-tip {
  position: fixed;
  z-index: 4000;
  transform: translateY(-50%);
  min-width: 96px;
  max-width: 200px;
  padding: 6px 9px;
  border-radius: 8px;
  background: #fff;
  color: var(--ds-title);
  border: 1px solid rgba(0, 138, 231, 0.22);
  box-shadow: 0 8px 20px rgba(0, 138, 231, 0.14);
  pointer-events: none;
  display: flex;
  flex-direction: column;
  gap: 1px;
  animation: rail-tip-in 0.18s cubic-bezier(0.22, 1, 0.36, 1) both;
}

.rail-tip .tip-label {
  font-size: 10px;
  font-weight: 600;
  color: var(--ds-brand);
  letter-spacing: 0.02em;
}

.rail-tip .tip-preview {
  font-size: 12px;
  font-weight: 600;
  color: var(--ds-title);
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@keyframes rail-tip-in {
  from {
    opacity: 0;
    transform: translateY(-50%) translateX(-4px);
  }
  to {
    opacity: 1;
    transform: translateY(-50%) translateX(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .rail-tip {
    animation: none;
  }
}
</style>
