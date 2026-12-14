<script setup lang="ts">
import { ASSISTANT_AVATAR_ALT, ASSISTANT_AVATAR_URL } from '../../shared/branding'

defineProps<{
  displayName: string
  examples: string[]
  skillNames: string[]
  chatEnabled: boolean
}>()

const emit = defineEmits<{
  example: [text: string]
  'skill-prompt': [name: string]
}>()
</script>

<template>
  <div class="welcome">
    <div class="hero">
      <img
        class="avatar"
        :src="ASSISTANT_AVATAR_URL"
        :alt="ASSISTANT_AVATAR_ALT"
        width="80"
        height="80"
      />
      <h1 class="title">你好，我是东审财税 AI 助手</h1>
      <p class="subtitle">从任务理解到文件交付，协助你完成财税工作每一步。</p>
      <p class="hello">
        <template v-if="displayName">{{ displayName }}，</template>
        <template v-if="chatEnabled">直接提问即可</template>
        <template v-if="skillNames.length">；也可查询<strong>本人</strong> OA 数据</template>
        <template v-else-if="!chatEnabled">暂无可用能力，请联系管理员</template>
        。
      </p>
      <div v-if="skillNames.length" class="skills" aria-label="可用能力标签">
        <button
          v-for="n in skillNames"
          :key="n"
          type="button"
          class="skill"
          :title="`了解并使用：${n}`"
          @click="emit('skill-prompt', n)"
        >
          {{ n }}
        </button>
      </div>
      <p v-if="skillNames.length" class="skills-hint">点能力标签了解用法，或点下方示例直接开始</p>
    </div>

    <div v-if="examples.length" class="examples">
      <button
        v-for="(ex, i) in examples.slice(0, 4)"
        :key="ex"
        type="button"
        class="chip"
        :style="{ '--i': i }"
        @click="emit('example', ex)"
      >
        {{ ex }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.welcome {
  max-width: var(--ds-chat-max);
  margin: 0 auto;
  padding: 36px 4px 12px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-height: min(56vh, 460px);
}
.hero {
  text-align: center;
  padding: 0 8px 4px;
}
.avatar {
  width: 80px;
  height: 80px;
  margin: 0 auto 12px;
  border-radius: 20px;
  object-fit: cover;
  display: block;
  background: #fff;
  box-shadow: 0 6px 18px rgba(0, 138, 231, 0.12);
  animation: rise 0.55s var(--ds-ease-spring) both;
}
.title {
  margin: 0 0 8px;
  font-family: var(--ds-font-display);
  font-size: 20px;
  font-weight: 700;
  color: var(--ds-title);
  line-height: 1.35;
  animation: rise 0.55s var(--ds-ease) 0.08s both;
}
.subtitle {
  margin: 0 auto;
  max-width: 28em;
  font-size: 14px;
  line-height: 1.55;
  color: var(--ds-body);
  animation: rise 0.55s var(--ds-ease) 0.12s both;
}
.hello {
  margin: 10px 0 0;
  font-size: 13px;
  color: var(--ds-muted);
  line-height: 1.5;
  animation: rise 0.55s var(--ds-ease) 0.16s both;
}
.skills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: center;
  margin-top: 12px;
  animation: rise 0.55s var(--ds-ease) 0.2s both;
}
.skill {
  padding: 4px 11px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.72);
  color: var(--ds-brand);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  backdrop-filter: blur(8px);
  transition: border-color 0.18s, background 0.18s, transform 0.18s var(--ds-ease);
}
.skill:hover {
  border-color: rgba(0, 138, 231, 0.35);
  background: #fff;
  transform: translateY(-1px);
}
.skills-hint {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--ds-muted);
  animation: rise 0.55s var(--ds-ease) 0.24s both;
}
.examples {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 20px;
}
.chip {
  border: 1px solid rgba(214, 226, 239, 0.9);
  background: rgba(255, 255, 255, 0.78);
  color: var(--ds-title);
  padding: 12px 14px;
  border-radius: var(--ds-radius);
  font-size: 13px;
  cursor: pointer;
  line-height: 1.45;
  text-align: left;
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  transition: border-color 0.18s, color 0.18s, background 0.18s, transform 0.2s var(--ds-ease),
    box-shadow 0.2s;
  animation: rise 0.5s var(--ds-ease) calc(0.28s + var(--i, 0) * 0.05s) both;
}
.chip:hover {
  border-color: rgba(0, 138, 231, 0.45);
  background: #fff;
  color: var(--ds-brand);
  transform: translateY(-2px);
  box-shadow: 0 8px 20px rgba(0, 117, 199, 0.1);
}

@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@media (max-width: 560px) {
  .examples {
    grid-template-columns: 1fr;
  }
  .welcome {
    min-height: auto;
    padding-top: 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .avatar,
  .title,
  .subtitle,
  .hello,
  .skills,
  .skills-hint,
  .chip {
    animation: none !important;
  }
}
</style>
