// Picking blocks: modifier clicks, long-press on touch, Esc to select, and the keys that act on a selection.
import { computed, ref, watch, onMounted, onUnmounted, type ComputedRef } from 'vue';
import { useUiStore } from '@/stores/ui.store';
import { deleteWithUndo } from '@/composables/useUndoableDelete';
import { useReadOnly } from '@/composables/useReadOnly';
import { IS_MAC } from '@/utils/platform';
import type { BlockRow } from '@/core/db/schema';

const HOLD_MS = 500;
const MOVE_PX = 8; // a finger is never perfectly still; less than this is still "holding"

export interface HoldActions {
  /** a long-press on a page you can't edit */
  readOnly?: (blockId: string) => void;
  /** the finger moved after a long-press: start dragging from here */
  drag?: (b: BlockRow, x: number, y: number) => void;
}

export function useBlockSelect(
  props: { readonly blocks: BlockRow[] },
  order: ComputedRef<string[]>,
  selectedInOrder: ComputedRef<string[]>,
  copySelection: () => void,
  hold: HoldActions = {},
) {
  const ui = useUiStore();
  const readOnly = useReadOnly();
  const hasSelection = computed(() => ui.selectedBlockIds.length > 0);

  /** ⌘/Ctrl+click toggles, Shift+click extends a range; a plain click leaves selection alone. */
  function onRowClick(b: BlockRow, e: MouseEvent) {
    if (readOnly.value) return;
    if (e.shiftKey && ui.lastSelectedId) {
      e.preventDefault();
      ui.selectRange(b.id, order.value);
    } else if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      ui.toggleSelected(b.id);
    } else if (ui.selectMode) {
      e.preventDefault();
      ui.toggleSelected(b.id); // mobile: after a long-press, plain taps select
    }
  }

  // on a Mac, Ctrl+click arrives as a right-click with no click event, so it marks from here
  function onRowContextMenu(b: BlockRow, e: MouseEvent) {
    if (IS_MAC && e.ctrlKey) onRowClick(b, e);
  }

  /**
   * Mobile press-and-hold: picks the block (select mode), and moving the finger after that drags it.
   * On a read-only page the hold goes to `hold.readOnly` instead (a guest comments).
   */
  let holdTimer: ReturnType<typeof setTimeout> | null = null;
  const heldId = ref<string | null>(null);
  let disarm = () => {};
  function onTouchStart(b: BlockRow, e: TouchEvent) {
    clearHold();
    const t = e.touches[0];
    if (!t) return;
    const start = { x: t.clientX, y: t.clientY };
    holdTimer = setTimeout(() => {
      holdTimer = null;
      navigator.vibrate?.(12);
      if (readOnly.value) return hold.readOnly?.(b.id);
      ui.setSelectMode(true);
      if (!ui.selectedBlockIds.includes(b.id)) ui.toggleSelected(b.id);
      arm(b, start);
    }, HOLD_MS);
  }
  // after the hold: lift the row, and turn the first real finger move into a drag
  function arm(b: BlockRow, start: { x: number; y: number }) {
    heldId.value = b.id;
    const move = (ev: TouchEvent) => {
      const t = ev.touches[0];
      if (!t || Math.hypot(t.clientX - start.x, t.clientY - start.y) < MOVE_PX) return;
      disarm();
      if (!hold.drag) return; // a list without drag-from-hold scrolls as usual
      ev.preventDefault();
      hold.drag(b, t.clientX, t.clientY);
    };
    const up = () => disarm();
    disarm = () => {
      heldId.value = null;
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', up);
      window.removeEventListener('touchcancel', up);
      disarm = () => {};
    };
    window.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('touchend', up);
    window.addEventListener('touchcancel', up);
  }
  function clearHold() {
    if (holdTimer) clearTimeout(holdTimer);
    holdTimer = null;
  }
  onUnmounted(() => disarm());

  async function deleteSelection() {
    const ids = [...selectedInOrder.value];
    ui.clearSelection();
    await deleteWithUndo(ids);
  }

  // a plain click anywhere unmarks; modifier clicks, the toolbar and the handle keep the selection
  function onDocPointerDown(e: MouseEvent | TouchEvent) {
    if (!hasSelection.value) return;
    const me = e as MouseEvent;
    if (me.metaKey || me.ctrlKey || me.shiftKey) return;
    const t = e.target as HTMLElement | null;
    if (t?.closest('.seltoolbar')) return;
    if (t?.closest('.handle')) return; // grabbing the handle drags the marked group — keep it marked
    // mobile select-mode: taps inside the document keep toggling; a tap outside it ends the mode
    if (ui.selectMode && t?.closest('.blk')) return;
    ui.clearSelection();
    ui.setSelectMode(false);
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && hasSelection.value) ui.clearSelection();
    // an Archive page has two lists (items, and an item's Content); only the one holding the marks acts
    if (!selectedInOrder.value.length) return;
    // Delete/Backspace on marked blocks removes them at once; Undo is on the bar that follows
    if ((e.key === 'Delete' || e.key === 'Backspace') && hasSelection.value) {
      const t = e.target as HTMLElement | null;
      if (!t?.isContentEditable && t?.tagName !== 'INPUT' && t?.tagName !== 'TEXTAREA') {
        e.preventDefault();
        void deleteSelection();
      }
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && hasSelection.value) {
      const t = e.target as HTMLElement | null;
      if (!t?.isContentEditable || !window.getSelection()?.toString()) {
        e.preventDefault();
        copySelection();
      }
    }
  }
  watch(
    hasSelection,
    (on) => {
      if (on) {
        window.addEventListener('keydown', onKey);
        // capture phase: unmark before the click reaches whatever it landed on
        document.addEventListener('mousedown', onDocPointerDown, true);
        document.addEventListener('touchstart', onDocPointerDown, true);
      } else {
        window.removeEventListener('keydown', onKey);
        document.removeEventListener('mousedown', onDocPointerDown, true);
        document.removeEventListener('touchstart', onDocPointerDown, true);
      }
    },
    { immediate: true },
  );

  // select exactly one block, out of its text, so the Delete key removes the block itself
  function selectOnly(id: string) {
    (document.activeElement as HTMLElement | null)?.blur();
    ui.clearSelection();
    ui.toggleSelected(id);
  }
  // Esc while typing in a block steps out of the text and selects that block
  function onEscapeToSelect(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || hasSelection.value) return;
    const t = e.target as HTMLElement | null;
    const id = t?.isContentEditable ? (t.closest('.blk') as HTMLElement | null)?.dataset.blockId : undefined;
    if (!id || !props.blocks.some((b) => b.id === id)) return;
    e.preventDefault();
    selectOnly(id);
  }
  onMounted(() => window.addEventListener('keydown', onEscapeToSelect));
  onUnmounted(() => window.removeEventListener('keydown', onEscapeToSelect));

  return { hasSelection, heldId, onRowClick, onRowContextMenu, onTouchStart, clearHold, deleteSelection, selectOnly };
}
