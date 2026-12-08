<script setup lang="ts">
// The block's comment button in the right margin: a count when there are comments, a "Comment" pill on hover when not.
import AppIcon from '@/components/primitives/AppIcon.vue';

const props = defineProps<{ count: number; active: boolean }>();
const emit = defineEmits<{ open: [] }>();
const label = () => (props.count ? `${props.count} comment${props.count > 1 ? 's' : ''}` : 'Comment on this line');
</script>

<template>
  <button
    type="button"
    class="cm"
    :class="{ has: count > 0, active }"
    data-read-ok
    :title="label()"
    :aria-label="label()"
    :aria-expanded="active"
    @click.stop="emit('open')"
    @mousedown.stop
    @dblclick.stop
  >
    <AppIcon :name="count ? 'comment' : 'comment-add'" :size="14" />
    <span v-if="count" class="n">{{ count }}</span>
    <span v-else class="say">Comment</span>
  </button>
</template>

<style scoped>
.cm {
  display: inline-flex; align-items: center; gap: 4px; flex: none;
  block-size: 26px; min-inline-size: 26px; padding: 0 6px; justify-content: center;
  border: 1px solid transparent; border-radius: 999px; background: none; cursor: pointer;
  color: var(--ink-faint); font: 700 10.5px var(--font-ui); line-height: 1; white-space: nowrap;
  opacity: 0; transition: opacity 120ms ease-out, background-color 140ms ease-out, color 140ms ease-out, border-color 140ms ease-out;
}
/* the label opens out only while the button itself is hovered, so a resting row stays quiet */
.say { max-inline-size: 0; overflow: hidden; transition: max-inline-size 160ms ease-out; }
.cm:hover, .cm:focus-visible {
  background: var(--surface); border-color: var(--accent-tint-border); color: var(--accent-deep);
  box-shadow: 0 4px 12px -6px rgba(20, 20, 50, 0.25);
}
.cm:hover .say, .cm:focus-visible .say { max-inline-size: 70px; }
.cm.has { opacity: 1; color: var(--accent-deep); background: var(--accent-tint); border-color: var(--accent-tint-border); }
.cm.active { opacity: 1; color: #fff; background: var(--accent); border-color: var(--accent); }
/* only the last part of a scoped selector is scoped, so the row and list classes need no :global (which drops the rest) */
.blk:hover > .cm, .cm:focus-visible { opacity: 1; }
.has-selection .cm:not(.has) { display: none; }

/* with a mouse it hangs in the right margin, mirroring the drag handle on the left */
@media (hover: hover) {
  .cm { position: absolute; inset-inline-start: calc(100% + 8px); inset-block-start: calc(var(--line-top, 0px) + var(--row-pad, 3px) - 1px); }
}
/* touch: only lines that already have comments show it; a long-press starts a new one */
@media (hover: none) {
  .cm:not(.has):not(.active) { display: none; }
  .cm { block-size: 28px; min-inline-size: 28px; }
}
</style>
