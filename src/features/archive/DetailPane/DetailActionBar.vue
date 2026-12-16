<script setup lang="ts">
// The detail pane's action bar (Back, Snooze, Pin, Move to…, ⓘ) and the snoozed strip under it.
import { computed, ref, onMounted, onUnmounted } from 'vue';
import type { BlockRow } from '@/core/db/schema';
import { blockService } from '@/services/block.service';
import { deleteWithUndo } from '@/composables/useUndoableDelete';
import { useTaskPin } from '../useTaskPin';
import { useUiStore } from '@/stores/ui.store';
import { useNoticeStore } from '@/stores/notice.store';
import { useReadOnly } from '@/composables/useReadOnly';
import { shortWhen, fullWhen } from '@/core/editor/snooze';
import SnoozeMenu from '@/features/editor/SnoozeMenu.vue';
import { useSnoozeShortcut } from '@/features/editor/useSnoozeShortcut';
import BaseButton from '@/components/primitives/BaseButton.vue';
import ActivityList from '@/features/editor/ActivityList.vue';

const props = defineProps<{ block: BlockRow; showBack: boolean }>();
const emit = defineEmits<{ back: []; moved: ['archive' | 'trash'] }>();
const ui = useUiStore();
const notices = useNoticeStore();

/* --- action bar: Snooze + Move to… (design/note-properties.md §4–5) --- */
const menu = ref<'snooze' | 'move' | 'info' | null>(null);
const snoozedUntil = computed(() => props.block?.props?.snoozedUntil as number | undefined);

function snooze(until: number | null) {
  if (props.block) blockService.snoozeBlock(props.block.id, until);
  menu.value = null;
}
const readOnly = useReadOnly();
useSnoozeShortcut(() => !!props.block && !readOnly.value, () => (menu.value = 'snooze'));

const { pinned, atCap, pinTitle, togglePin } = useTaskPin(() => props.block);

/**
 * Move to → Archive.
 *
 * The write was never the problem — `props.archived = 1` landed correctly every time. What was
 * missing was everything after it. Archiving takes the item out of the open list, and on a phone
 * this pane is shown INSTEAD of that list, so the screen after the tap was identical to the screen
 * before it: same task, same title, no list to watch a row vanish from. The action read as broken
 * while the database said otherwise (design/ui-test-plan.md §M).
 *
 * So: say it happened, then leave. `moved` lets the page drop the selection and go back.
 */
async function moveToArchive() {
  const block = props.block;
  menu.value = null;
  if (!block) return;
  try {
    await blockService.archiveBlock(block.id);
    notices.info('Moved to Archive');
    emit('moved', 'archive');
  } catch {
    // a failed write must not silently look like a successful one — this is the whole point of the bar
    notices.danger('Could not move this task to Archive');
  }
}
async function moveToTrash() {
  const block = props.block;
  menu.value = null;
  if (!block) return;
  try {
    await deleteWithUndo([block.id]);
    emit('moved', 'trash');
  } catch {
    notices.danger('Could not move this task to Trash');
  }
}

function onDocDown(e: MouseEvent) {
  if (!(e.target as HTMLElement).closest('.menu-wrap')) menu.value = null;
}
onMounted(() => document.addEventListener('mousedown', onDocDown));
onUnmounted(() => document.removeEventListener('mousedown', onDocDown));
</script>

<template>
    <div class="actionbar">
      <!--
        Chevron only. "List" named the destination in words the rest of the app never uses — the
        list has no label on screen to match it against — and a back arrow is the one control on a
        phone nobody needs told. Dropping the word buys the width back for Snooze / Move to…, which
        are the actions people came here for.
      -->
      <button v-if="showBack" class="back" data-read-ok aria-label="Back to list" @click="emit('back')">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
             stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M15 18 9 12l6-6" />
        </svg>
      </button>

      <template v-if="!readOnly">
      <!-- Snooze: sets a reminder time on the item (delivered once sync is on) -->
      <div class="menu-wrap">
        <BaseButton size="sm" variant="bordered" @click="menu = menu === 'snooze' ? null : 'snooze'">
          {{ snoozedUntil ? `Snoozed · ${shortWhen(snoozedUntil)}` : 'Snooze' }}
        </BaseButton>
        <div v-if="menu === 'snooze'" class="menu snooze">
          <SnoozeMenu :snoozed="!!snoozedUntil" @pick="snooze" @close="menu = null" />
        </div>
      </div>

      <BaseButton
        size="sm"
        variant="bordered"
        :class="{ pinon: pinned }"
        :disabled="!!block.checked || atCap"
        :title="pinTitle"
        :aria-pressed="pinned"
        @click="togglePin"
      >
        📌 {{ pinned ? 'Pinned' : 'Pin' }}
      </BaseButton>

      <!-- Move to…: Archive keeps it, Trash soft-deletes it -->
      <div class="menu-wrap">
        <BaseButton size="sm" variant="bordered" @click="menu = menu === 'move' ? null : 'move'">Move to…</BaseButton>
        <div v-if="menu === 'move'" class="menu">
          <button @click="moveToArchive">Archive</button>
          <button class="danger" @click="moveToTrash">Trash</button>
        </div>
      </div>
      </template>

      <div class="spacer" />

      <!-- Activity is reference info, not the main event: it lives behind an ⓘ instead of taking
           permanent space below the content the user actually writes. -->
      <div class="menu-wrap">
        <button class="info" data-read-ok title="Activity & details" aria-label="Activity and details" @click="menu = menu === 'info' ? null : 'info'">ⓘ</button>
        <div v-if="menu === 'info'" class="menu wide">
          <div class="mlabel">ACTIVITY</div>
          <ActivityList :block-id="block.id" :limit="6" />
          <div class="mlabel">DETAILS</div>
          <button v-if="!readOnly" class="histlink" @click="ui.openHistory(block.id); menu = null">↺ Version history</button>
          <div class="act-row muted">Version {{ block.version }} · saved locally</div>
        </div>
      </div>
    </div>

    <div v-if="snoozedUntil" class="snoozebar">💤 Snoozed until {{ fullWhen(snoozedUntil) }}</div>
</template>

<style scoped>
.actionbar { display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 20px; border-bottom: 1px solid var(--divider-faint); }
.menu-wrap { position: relative; }
.menu { position: absolute; inset-block-start: calc(100% + 4px); inset-inline-start: 0; z-index: 40; inline-size: 176px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-item); box-shadow: var(--sh-modal, var(--sh-hairline)); padding: 5px; }
.menu button { display: block; inline-size: 100%; text-align: start; border: none; background: none; cursor: pointer; border-radius: var(--r-row); padding: 7px 9px; font: 500 12px var(--font-ui); color: var(--ink-secondary); }
.menu button:hover { background: var(--divider-faint); color: var(--ink-body); }
.menu button.danger { color: var(--danger); }
.menu button.danger:hover { background: var(--danger-tint); color: var(--danger-deep); }
.menu button.clear { color: var(--ink-faint); border-top: 1px solid var(--divider-faint); margin-top: 3px; }
.menu.snooze { inline-size: 224px; }
.snoozebar { padding: 8px 20px; background: var(--warn-tint); color: var(--warn-deep); font: 600 11.5px var(--font-ui); border-bottom: 1px solid var(--warn-tint-border); }
/* the extra class outranks BaseButton's own .v-bordered */
.actionbar .pinon { border-color: var(--accent); color: var(--accent-deep); background: var(--accent-tint); }

.spacer { flex: 1; }
.info { inline-size: 26px; block-size: 26px; border: none; background: none; cursor: pointer; border-radius: 50%; color: var(--ink-faint); font-size: 14px; }
.info:hover { background: var(--surface-muted); color: var(--ink-body); }
.menu.wide { inline-size: 250px; inset-inline-start: auto; inset-inline-end: 0; padding: 9px 11px; }
.mlabel { font: 700 9.5px var(--font-ui); letter-spacing: 0.5px; color: var(--ink-faint); margin: 4px 0 6px; }
.act-row { display: flex; align-items: center; gap: 8px; font: 400 11.5px var(--font-ui); color: var(--ink-muted); margin-bottom: 6px; }
.act-row.muted { color: var(--ink-faint); } /* the DETAILS line; activity rows style themselves */
.histlink {
  display: block; inline-size: 100%; text-align: start; margin-block-start: 4px;
  border: none; background: none; cursor: pointer; border-radius: var(--r-row); padding: 6px 8px;
  font: 600 11.5px var(--font-ui); color: var(--accent-deep);
}
.histlink:hover { background: var(--accent-tint); }

/* a square target, not a text button — 44px on every side without an invisible overlay */
.back {
  display: grid; place-items: center; flex: none;
  inline-size: 44px; block-size: 44px; margin-inline-start: -10px;
  border: none; background: none; cursor: pointer; border-radius: 50%;
  color: var(--ink-body);
}
.back:hover { background: var(--surface-muted); }
.back:active { background: var(--divider-faint); }

@media (max-width: 720px) {
  .actionbar { padding: 0 12px; height: 52px; }
}
</style>
