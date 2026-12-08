<script setup lang="ts">
// Header chip on a page you can read but not change, so the missing controls read as a decision.
import { computed } from 'vue';
import AppIcon from '@/components/primitives/AppIcon.vue';
import { useReadOnlyWhy } from '@/composables/useReadOnly';

const why = useReadOnlyWhy();
const chip = computed(() =>
  why.value === 'guest'
    ? { icon: 'eye' as const, label: 'View only · you can comment', title: 'You’re a guest in this project: you can read its pages and comment on them' }
    : { icon: 'lock' as const, label: 'Private copy · read-only', title: 'You can read this page but not change it' },
);
</script>

<template>
  <span class="ro-chip" :class="{ guest: why === 'guest' }" :title="chip.title">
    <AppIcon :name="chip.icon" :size="12" /><span class="lbl">{{ chip.label }}</span>
  </span>
</template>

<style scoped>
.ro-chip {
  display: inline-flex; align-items: center; gap: 5px; flex: none; white-space: nowrap;
  padding: 3px 8px; border-radius: var(--r-chip); background: var(--surface-muted);
  font: 700 10px var(--font-ui); color: var(--ink-muted);
}
.ro-chip.guest { background: var(--accent-tint); color: var(--accent-deep); }
@media (max-width: 720px) { .ro-chip .lbl { display: none; } }
</style>
