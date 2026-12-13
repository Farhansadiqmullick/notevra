<script setup lang="ts">
import { ref, watch } from 'vue';
import { useTheme } from '@/composables/useTheme';

const props = defineProps<{ id: string; code: string }>();
const { mode, palette } = useTheme();
const svg = ref('');
const failed = ref(false);
let run = 0;

// mermaid's colour maths only reads plain colours, so skip tokens like color-mix()
function token(name: string): string | undefined {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return /^(#|rgb|hsl)/.test(v) ? v : undefined;
}

function themeVariables() {
  return {
    background: token('--surface'),
    primaryColor: token('--accent-tint'),
    primaryBorderColor: token('--accent'),
    primaryTextColor: token('--ink'),
    secondaryColor: token('--surface-muted'),
    tertiaryColor: token('--surface-subtle'),
    lineColor: token('--ink-muted'),
    textColor: token('--ink-body'),
    fontFamily: getComputedStyle(document.body).fontFamily,
  };
}

async function draw() {
  const mine = ++run;
  const code = props.code.trim();
  if (!code) {
    svg.value = '';
    failed.value = false;
    return;
  }
  try {
    const { default: mermaid } = await import('mermaid');
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: 'base',
      themeVariables: themeVariables(),
    });
    const out = await mermaid.render(`mermaid-${props.id}-${mine}`, code);
    if (mine !== run) return;
    svg.value = out.svg;
    failed.value = false;
  } catch {
    if (mine !== run) return;
    svg.value = '';
    failed.value = true;
  }
}

watch([() => props.code, mode, palette], draw, { immediate: true });
</script>

<template>
  <div v-if="failed" class="failed">
    <p class="msg">Couldn't draw this diagram</p>
    <pre class="src">{{ code }}</pre>
  </div>
  <!-- strict mode: mermaid sanitises the SVG, so labels can't carry HTML or scripts -->
  <div v-else-if="svg" class="diagram" v-html="svg" />
  <div v-else class="diagram empty">Drawing…</div>
</template>

<style scoped>
.diagram { background: var(--surface); padding: 16px; overflow-x: auto; text-align: center; }
.diagram :deep(svg) { max-width: 100%; height: auto; }
.empty { font: 500 12px 'JetBrains Mono'; color: var(--ink-faint); }
.failed { background: var(--code-bg); padding: 14px 16px; }
.msg { margin: 0 0 8px; font: 600 12px 'JetBrains Mono'; color: var(--code-meta); }
.src { margin: 0; overflow-x: auto; font: 400 12px/1.8 'JetBrains Mono'; color: var(--code-ink); white-space: pre; }
</style>
