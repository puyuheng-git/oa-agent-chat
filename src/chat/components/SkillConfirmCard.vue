<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { WarningFilled } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { decideConfirmation, type ConfirmationPendingData, type Reply } from '../api'
import { isConfirmationExpired } from '../confirm-expiry'
import { errorMessage } from '../../shared/http'

const props = defineProps<{
  data: ConfirmationPendingData
  content?: string
  /** 由 App 发起确认并写回所属会话；未传时卡片自己请求。 */
  submitDecision?: (kind: 'confirm' | 'reject') => Promise<Reply>
}>()

const emit = defineEmits<{
  resolved: [reply: Reply]
}>()

const loading = ref<'confirm' | 'reject' | null>(null)
const done = ref<'confirm' | 'reject' | null>(null)
const showBody = ref(false)
const nowMs = ref(Date.now())
let expireTimer: number | undefined

onMounted(() => {
  expireTimer = window.setInterval(() => {
    nowMs.value = Date.now()
  }, 1000)
})
onUnmounted(() => {
  if (expireTimer != null) window.clearInterval(expireTimer)
})

const expired = computed(() => isConfirmationExpired(props.data.expire_at, nowMs.value))
const actionsDisabled = computed(() => !!loading.value || expired.value || !!done.value)

const preview = computed(() => props.data.preview || {})
const isSkill = computed(() => (props.data.confirm_kind || preview.value.kind) === 'skill_pack')
const isPlan = computed(
  () => (props.data.confirm_kind || preview.value.kind) === 'agent_plan',
)
const actionLabel = computed(() => (preview.value.action === 'update' ? '更新' : '创建'))
const planText = computed(() => {
  const fromData = (props.data.plan_text || '').trim()
  if (fromData) return fromData
  return String(preview.value.plan_text || '').trim()
})
const planSteps = computed(() => {
  const steps = preview.value.steps
  return Array.isArray(steps) ? steps : []
})
const title = computed(() => {
  if (isPlan.value) return '确认执行计划'
  if (isSkill.value) {
    const name = preview.value.name || '未命名'
    return `确认${actionLabel.value}个人 Skill「${name}」`
  }
  return '请确认操作'
})
const confirmButtonLabel = computed(() => {
  if (isPlan.value) return '确认执行'
  if (isSkill.value) return `确认${actionLabel.value}`
  return '确认'
})
const doneLabel = computed(() => {
  if (done.value === 'reject') {
    return isPlan.value ? '已取消，未执行' : '已取消，未保存'
  }
  if (isPlan.value) return '已确认，开始执行'
  if (isSkill.value) return '已确认写入'
  return '已确认'
})

async function act(kind: 'confirm' | 'reject') {
  if (done.value || loading.value || expired.value) return
  const taskId = props.data.task_id
  const token = props.data.token
  if (!taskId || !token) {
    ElMessage.error('确认信息不完整，请重新发起')
    return
  }
  loading.value = kind
  try {
    // 父级接管时，结果在返回前已写入消息所属会话，切走卸载卡片也不会丢
    const reply = props.submitDecision
      ? await props.submitDecision(kind)
      : (await decideConfirmation(taskId, token, kind)).reply
    done.value = kind
    if (!props.submitDecision) emit('resolved', reply)
    ElMessage.success(kind === 'confirm' ? '已确认' : '已取消')
  } catch (e) {
    ElMessage.error(errorMessage(e))
  } finally {
    loading.value = null
  }
}
</script>

<template>
  <div class="card">
    <div class="head">
      <el-icon color="#F79009"><WarningFilled /></el-icon>
      <strong>{{ title }}</strong>
    </div>
    <p v-if="content && !isPlan" class="desc">{{ content }}</p>
    <template v-if="isPlan">
      <p v-if="preview.message_preview" class="meta">
        <span class="label">问题</span>{{ preview.message_preview }}
      </p>
      <p v-if="preview.risky" class="risk-hint">包含写操作或副作用，确认后才会执行。</p>
      <ol v-if="planSteps.length" class="plan-steps">
        <li v-for="(s, i) in planSteps" :key="s.index ?? i">
          <span class="tool">{{ s.tool || '工具' }}</span>
          <span v-if="s.side_effect" class="side">写</span>
          <span v-if="s.summary" class="sum">{{ s.summary }}</span>
        </li>
      </ol>
      <pre v-else-if="planText" class="md plan-md">{{ planText }}</pre>
      <p v-else-if="content" class="desc">{{ content }}</p>
    </template>
    <template v-else-if="isSkill">
      <p v-if="preview.description" class="meta">
        <span class="label">描述</span>{{ preview.description }}
      </p>
      <button v-if="preview.skill_md" type="button" class="toggle" @click="showBody = !showBody">
        {{ showBody ? '收起 SKILL.md' : '展开 SKILL.md 草稿' }}
      </button>
      <pre v-if="showBody && preview.skill_md" class="md">{{ preview.skill_md }}</pre>
    </template>
    <p v-if="expired && !done" class="expired-hint">确认已过期，请重新发起请求</p>
    <div v-if="!done" class="acts">
      <button type="button" class="reject" :disabled="actionsDisabled" @click="act('reject')">
        {{ loading === 'reject' ? '处理中…' : '取消' }}
      </button>
      <button type="button" class="approve" :disabled="actionsDisabled" @click="act('confirm')">
        {{ loading === 'confirm' ? '处理中…' : confirmButtonLabel }}
      </button>
    </div>
    <div v-else class="result">
      {{ doneLabel }}
    </div>
  </div>
</template>

<style scoped>
.card {
  margin-top: 10px;
  padding: 12px;
  border-radius: var(--ds-radius-sm, 8px);
  border: 1px solid #f9dbaf;
  background: var(--ds-warning-bg, #fffaf0);
}
.head {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ds-title, #101828);
  font-size: 13px;
}
.desc,
.meta {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--ds-body, #344054);
  white-space: pre-wrap;
}
.label {
  display: inline-block;
  margin-right: 6px;
  color: #b54708;
  font-weight: 600;
}
.toggle {
  margin-top: 8px;
  border: none;
  background: transparent;
  color: var(--ds-brand, #2563eb);
  font-size: 12px;
  cursor: pointer;
  padding: 0;
}
.md {
  margin: 8px 0 0;
  max-height: 240px;
  overflow: auto;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--ds-line, #e5e7eb);
  background: #fff;
  font-size: 11px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
}
.acts {
  display: flex;
  gap: 8px;
  margin-top: 12px;
  justify-content: flex-end;
}
.acts button {
  height: 32px;
  padding: 0 14px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
}
.reject {
  border: 1px solid var(--ds-line, #e5e7eb);
  background: #fff;
  color: var(--ds-body, #344054);
}
.approve {
  border: none;
  background: var(--ds-brand, #2563eb);
  color: #fff;
}
.acts button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
  filter: grayscale(0.35);
}
.expired-hint {
  margin: 10px 0 0;
  font-size: 12px;
  color: #b54708;
  font-weight: 600;
}
.result {
  margin-top: 10px;
  font-size: 12px;
  color: #b54708;
}
.risk-hint {
  margin: 8px 0 0;
  font-size: 12px;
  color: #b54708;
  font-weight: 600;
}
.plan-steps {
  margin: 10px 0 0;
  padding-left: 1.25rem;
  font-size: 12px;
  line-height: 1.55;
  color: var(--ds-body, #344054);
}
.plan-steps li {
  margin-bottom: 4px;
}
.plan-steps .tool {
  font-weight: 600;
  color: var(--ds-title, #101828);
}
.plan-steps .side {
  display: inline-block;
  margin-left: 6px;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  background: #fef3c7;
  color: #b54708;
}
.plan-steps .sum {
  margin-left: 6px;
  color: var(--ds-muted, #667085);
}
.plan-md {
  max-height: 280px;
}
</style>
