<script setup lang="ts">
import DocumentColumn from './DocumentColumn.vue'

defineProps<{ active: boolean }>()
</script>

<template>
  <section class="docs">
    <header class="head">
      <div>
        <h2>文档中心</h2>
        <p>左侧为导出文件，右侧为上传附件；可按文件名与时间筛选</p>
      </div>
    </header>
    <div class="cols">
      <DocumentColumn :active="active" origin="export" title="导出的" />
      <DocumentColumn :active="active" origin="upload" title="我上传的" />
    </div>
  </section>
</template>

<style scoped>
.docs {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--ds-page);
}
.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 24px 12px;
  border-bottom: 1px solid var(--ds-line);
  flex-wrap: wrap;
}
.head h2 {
  margin: 0 0 4px;
  font-size: 18px;
  color: var(--ds-title);
  font-weight: 650;
}
.head p {
  margin: 0;
  font-size: 13px;
  color: var(--ds-muted);
}
.cols {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  padding: 16px 24px 24px;
}
@media (max-width: 900px) {
  .cols {
    grid-template-columns: 1fr;
    overflow-y: auto;
  }
  .cols :deep(.col) {
    min-height: 360px;
  }
}
</style>
