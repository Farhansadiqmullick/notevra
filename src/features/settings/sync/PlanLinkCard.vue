<script setup lang="ts">
// Paste a Brief to Plan link to add (or connect again) that plan as a page.
import { ref } from 'vue';
import BaseButton from '@/components/primitives/BaseButton.vue';
import { askForPlan } from '@/features/plans/planRequest';

const link = ref('');

function add() {
  if (!link.value.trim()) return;
  askForPlan(link.value);
  link.value = '';
}
</script>

<template>
  <form class="card" @submit.prevent="add">
    <div class="sec-title">Brief to Plan</div>
    <div class="plan-row">
      <input v-model="link" class="plan-input" type="text" placeholder="Paste a plan link or its slug" aria-label="Brief to Plan link" />
      <BaseButton type="submit" size="sm" :disabled="!link.trim()">Add plan</BaseButton>
    </div>
  </form>
  <p class="note">Adds a plan from Brief to Plan as a page in Personal or one of your projects. Works for as long as Brief to Plan keeps the plan. If it’s already in one of your pages, Notevra opens that instead of adding it twice.</p>
</template>

<style scoped src="../settings.css"></style>
<style scoped>
.plan-row { display: flex; gap: 10px; align-items: center; }
.plan-input { flex: 1; min-inline-size: 0; block-size: 36px; padding: 0 12px; border: 1px solid var(--border-strong); border-radius: var(--r-control); background: var(--surface); font: 400 14px var(--font-ui); color: var(--ink); }
.plan-input:focus { outline: none; border-color: var(--accent); }
</style>
