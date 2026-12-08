<script setup lang="ts">
import { computed } from 'vue'
import type { AgentTodoItem, AgentTodoStatus } from '../types'

const props = defineProps<{ todos: AgentTodoItem[] }>()

const openCount = computed(
  () => props.todos.filter((t) => t.status === 'pending' || t.status === 'in_progress').length,
)

function statusLabel(s: AgentTodoStatus): string {
  switch (s) {
    case 'in_progress':
      return '进行中'
    case 'done':
      return '完成'
    case 'cancelled':
      return '取消'
    default:
      return '待办'
  }
}
</script>

<template>
  <div v-if="todos.length" class="todos">
    <div class="head">
      <span class="title">任务清单</span>
      <span v-if="openCount" class="open">{{ openCount }} 项未完成</span>
    </div>
    <ul class="list">
      <li v-for="t in todos" :key="t.id" :class="['row', t.status]">
        <span class="mark" aria-hidden="true" />
        <div class="body">
          <div class="line">
            <span class="name">{{ t.title }}</span>
            <span class="badge">{{ statusLabel(t.status) }}</span>
          </div>
          <p v-if="t.evidence" class="evidence">{{ t.evidence }}</p>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.todos {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--ds-page, #f8fafc);
  border: 1px solid var(--ds-line, #e5e7eb);
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.title {
  font-size: 12px;
  font-weight: 700;
  color: var(--ds-title, #101828);
}
.open {
  font-size: 11px;
  font-weight: 600;
  color: #b54708;
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.row {
  display: flex;
  gap: 8px;
  align-items: flex-start;
}
.mark {
  width: 8px;
  height: 8px;
  margin-top: 5px;
  border-radius: 50%;
  background: #98a2b3;
  flex-shrink: 0;
}
.row.in_progress .mark {
  background: var(--ds-brand, #2563eb);
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.18);
}
.row.done .mark {
  background: #12b76a;
}
.row.cancelled .mark {
  background: #d0d5dd;
}
.body {
  min-width: 0;
  flex: 1;
}
.line {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ds-title, #101828);
  line-height: 1.4;
  word-break: break-word;
}
.row.done .name,
.row.cancelled .name {
  color: var(--ds-muted, #667085);
  font-weight: 500;
}
.row.cancelled .name {
  text-decoration: line-through;
}
.badge {
  flex-shrink: 0;
  font-size: 10px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
  background: #eef2f6;
  color: #475467;
}
.row.in_progress .badge {
  background: var(--ds-brand-soft, #e8f3ff);
  color: var(--ds-brand, #2563eb);
}
.row.done .badge {
  background: #ecfdf3;
  color: #027a48;
}
.evidence {
  margin: 4px 0 0;
  font-size: 11px;
  color: var(--ds-muted, #667085);
  line-height: 1.4;
}
</style>
