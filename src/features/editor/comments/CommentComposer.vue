<script setup lang="ts">
// The write box under a thread: Enter sends, Shift+Enter starts a new line.
import { ref } from 'vue';
import AppIcon from '@/components/primitives/AppIcon.vue';
import { COMMENT_MAX } from '@/services/comment.service';

defineProps<{ placeholder: string }>();
const emit = defineEmits<{ send: [body: string] }>();

const box = ref<HTMLTextAreaElement | null>(null);
const draft = ref('');

function submit() {
  if (!draft.value.trim()) return;
  emit('send', draft.value);
  draft.value = '';
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    submit();
  }
}

defineExpose({ focus: () => box.value?.focus() });
</script>

<template>
  <form class="composer" @submit.prevent="submit">
    <textarea ref="box" v-model="draft" class="field" rows="1" :maxlength="COMMENT_MAX" :placeholder="placeholder" @keydown="onKey" />
    <button type="submit" class="send" :disabled="!draft.trim()" title="Send (Enter)" aria-label="Send comment"><AppIcon name="send" :size="14" /></button>
  </form>
</template>

<style scoped>
.composer { display: flex; align-items: flex-end; gap: 6px; padding: 10px 10px 10px 14px; border-block-start: 1px solid var(--divider-faint); }
.field {
  inline-size: 100%; box-sizing: border-box; resize: none; field-sizing: content; max-block-size: 140px;
  padding: 7px 10px; border: 1px solid var(--border-strong); border-radius: 10px;
  background: var(--surface); color: var(--ink-body); font: 13px/1.45 var(--font-ui); outline: none;
}
.field:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-tint); }
.send {
  flex: none; inline-size: 32px; block-size: 32px; border-radius: 10px; border: none; cursor: pointer;
  display: grid; place-items: center; background: var(--accent); color: #fff;
  transition: background-color 140ms, opacity 140ms;
}
.send:hover { background: var(--accent-hover); }
.send:disabled { opacity: 0.35; cursor: default; }
</style>
