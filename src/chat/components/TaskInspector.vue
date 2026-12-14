<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowDown, ArrowUp } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import type { AgentTask, ArtifactFile, TaskStep } from '../types'
import { downloadExportFile } from '../api'
import { errorMessage } from '../../shared/http'
import TaskProgressCard from './TaskProgressCard.vue'
import StepTimeline from './StepTimeline.vue'
import ToolActivityList from './ToolActivityList.vue'
import ArtifactCard from './ArtifactCard.vue'
import ApprovalCard from './ApprovalCard.vue'
import EmptyState from './EmptyState.vue'
import { previewFromArtifact, type PreviewFile } from '../preview-file'

const props = defineProps<{
  task: AgentTask | null
  open: boolean
  threadId?: string
}>()

const emit = defineEmits<{
  'update:open': [v: boolean]
  approve: [id: string]
  reject: [id: string]
  'preview-file': [f: PreviewFile]
}>()

const stepsExpanded = ref(true)

/** 未实际调用工具 / 生成文件时，不展示对应步骤行。 */
function filterSteps(task: AgentTask): TaskStep[] {
  return task.steps.filter((s) => {
    if (s.id === 'tools') return task.tools.length > 0
    if (s.id === 'files' || s.id === 'deliver') return task.artifacts.length > 0
    return true
  })
}

const visibleSteps = computed(() => (props.task ? filterSteps(props.task) : []))

watch(
  () => props.task?.id,
  () => {
    stepsExpanded.value = true
  },
)

function onPreview(file: ArtifactFile) {
  if (!file.previewable) return
  const preview = previewFromArtifact(file)
  emit('preview-file', preview)
}

async function onDownload(file: ArtifactFile) {
  if (file.exportTicket) {
    try {
      await downloadExportFile(file.exportTicket, file.name)
    } catch (e) {
      ElMessage.error(errorMessage(e))
    }
    return
  }
  if (!file.downloadUrl) {
    ElMessage.info('该文件暂无真实下载地址（演示数据或后端未提供）')
    return
  }
  window.open(file.downloadUrl, '_blank', 'noopener')
}
</script>

<template>
  <div :class="['inspector', { open }]">
    <div class="scroll">
      <section class="sec">
        <h3>当前任务</h3>
        <TaskProgressCard v-if="task" :task="task" :thread-id="threadId" />
        <EmptyState
          v-else
          title="暂无运行任务"
          description="发送消息后，工具调用与生成文件会出现在这里。"
        />
      </section>

      <template v-if="task">
        <section v-if="visibleSteps.length" class="sec">
          <button type="button" class="sec-toggle" @click="stepsExpanded = !stepsExpanded">
            <h3>执行步骤</h3>
            <el-icon>
              <ArrowUp v-if="stepsExpanded" />
              <ArrowDown v-else />
            </el-icon>
          </button>
          <StepTimeline :steps="visibleSteps" :expanded="stepsExpanded" />
        </section>

        <section v-if="task.tools.length" class="sec">
          <h3>工具调用</h3>
          <ToolActivityList :tools="task.tools" />
        </section>

        <section v-if="task.artifacts.length" class="sec">
          <h3>生成文件</h3>
          <ArtifactCard
            v-for="f in task.artifacts"
            :key="f.id"
            :file="f"
            @preview="onPreview"
            @download="onDownload"
          />
        </section>

        <section v-if="task.approvals.length" class="sec">
          <h3>待审批事项</h3>
          <ApprovalCard
            v-for="a in task.approvals"
            :key="a.id"
            :item="a"
            @approve="emit('approve', $event)"
            @reject="emit('reject', $event)"
          />
        </section>
      </template>
    </div>

  </div>
</template>

<style scoped>
.inspector {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: transparent;
}
.scroll {
  flex: 1;
  overflow-y: auto;
  padding: 16px 14px 28px;
}
.sec {
  margin-bottom: 12px;
  padding: 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.82);
  border: 1px solid rgba(220, 230, 241, 0.9);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}
.sec h3 {
  margin: 0 0 10px;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--ds-muted);
}
.sec-toggle {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border: none;
  background: transparent;
  padding: 0;
  cursor: pointer;
  margin-bottom: 4px;
  color: var(--ds-muted);
}
.sec-toggle h3 {
  margin: 0;
}
</style>
