<script setup lang="ts">
// A line's comment count in the right margin; while the edit bar shows, its own comment button takes over.
import AppIcon from '@/components/primitives/AppIcon.vue';

// bar: this line has an edit bar to hand over to on hover
const props = defineProps<{ count: number; active: boolean; bar: boolean }>();
const emit = defineEmits<{ open: [] }>();
const label = () => (props.count ? `${props.count} comment${props.count > 1 ? 's' : ''}` : 'Comments');
</script>

<template>
  <button
    type="button"
    class="cm"
    :class="{ has: count > 0, active, 'with-bar': bar }"
    data-read-ok
    :title="label()"
    :aria-label="label()"
    :aria-expanded="active"
    @click.stop="emit('open')"
    @mousedown.stop
    @dblclick.stop
  >
    <AppIcon name="comment" :size="14" />
    <span v-if="count" class="n">{{ count }}</span>
  </button>
</template>

<style scoped>
.cm {
  display: inline-flex; align-items: center; gap: 4px; flex: none;
  block-size: 26px; min-inline-size: 26px; padding: 0 6px; justify-content: center;
  border: 1px solid var(--accent-tint-border); border-radius: 999px; background: var(--accent-tint); cursor: pointer;
  color: var(--accent-deep); font: 700 10.5px var(--font-ui); line-height: 1; white-space: nowrap;
  transition: opacity 120ms ease-out, background-color 140ms ease-out, color 140ms ease-out, border-color 140ms ease-out;
}
.cm.active { color: #fff; background: var(--accent); border-color: var(--accent); }

/* with a mouse it hangs in the right margin, mirroring the drag handle on the left */
@media (hover: hover) {
  .cm { position: absolute; inset-inline-start: calc(100% + 8px); inset-block-start: calc(var(--line-top, 0px) + var(--row-pad, 3px) - 1px); }
}
/* the edit bar shows the count while it's open, so the badge steps aside (phone widths have no hover bar) */
@media (hover: hover) and (min-width: 721px) {
  .blk:hover > .cm.with-bar, .blk.editing > .cm.with-bar { opacity: 0; pointer-events: none; }
  .has-selection .blk:hover > .cm.with-bar { opacity: 1; pointer-events: auto; }
}
@media (hover: none) {
  .cm { block-size: 28px; min-inline-size: 28px; }
}
</style>
