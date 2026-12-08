// A page you may read but not change: a member's private copy, or any page in a project you're a guest in.
import { computed, inject, provide, ref, type ComputedRef, type Directive, type InjectionKey, type Ref } from 'vue';
import type { NoteRow } from '@/core/db/schema';
import { useNotesStore } from '@/stores/notes.store';

export type ReadOnlyWhy = 'copy' | 'guest' | null;

const READ_ONLY: InjectionKey<Ref<boolean>> = Symbol('readOnly');
const READ_ONLY_WHY: InjectionKey<Ref<ReadOnlyWhy>> = Symbol('readOnlyWhy');

export const isPrivateCopy = (note?: Pick<NoteRow, 'properties'> | null): boolean => !!note?.properties?.privateCopy;

/** Called by a page; everything rendered inside it reads the answer with `useReadOnly`. */
export function provideReadOnly(note: { readonly value: NoteRow | null | undefined }): {
  readOnly: ComputedRef<boolean>;
  guest: ComputedRef<boolean>;
} {
  const notesStore = useNotesStore();
  const guest = computed(() => notesStore.isGuestIn(note.value?.workspaceId));
  const why = computed<ReadOnlyWhy>(() => (guest.value ? 'guest' : isPrivateCopy(note.value) ? 'copy' : null));
  const readOnly = computed(() => why.value !== null);
  provide(READ_ONLY, readOnly);
  provide(READ_ONLY_WHY, why);
  return { readOnly, guest };
}

export function useReadOnly(): Ref<boolean> {
  return inject(READ_ONLY, ref(false));
}

export function useReadOnlyWhy(): Ref<ReadOnlyWhy> {
  return inject(READ_ONLY_WHY, ref(null));
}

const CONTROLS = 'button, input, select, textarea, label, [role="checkbox"]';
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
// cut, paste, undo, redo, duplicate and the line keys; ⌘K, ⌘C and ⌘A stay free
const EDIT_CHORDS = new Set(['x', 'v', 'z', 'y', 'd', 'enter', 'backspace', 'delete']);
const READ_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Escape']);

const isOn = (e: Event) => (e.currentTarget as HTMLElement).hasAttribute('data-read-only');
const allowed = (t: EventTarget | null) => t instanceof Element && !!t.closest('[data-read-ok]');
const stop = (e: Event) => {
  e.preventDefault();
  e.stopPropagation();
};

function onClick(e: Event) {
  if (!isOn(e) || allowed(e.target)) return;
  if (e.target instanceof Element && e.target.closest(CONTROLS)) stop(e);
}

type Key = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey'>;

/** Would this key change the page? Reading keys (arrows, ⌘C, ⌘A, ⌘K, Space) stay free. */
export function isEditKey(k: Key, inField: boolean): boolean {
  if (k.metaKey || k.ctrlKey) return EDIT_CHORDS.has(k.key.toLowerCase());
  if (k.altKey && k.code === 'KeyS') return true; // ⌥S snoozes
  if (k.key === 'Backspace' || k.key === 'Delete') return true;
  if (inField) return !READ_KEYS.has(k.key);
  return k.key.length === 1 && k.key !== ' ';
}

function onKeydown(e: Event) {
  if (!isOn(e) || allowed(e.target)) return;
  const inField = e.target instanceof Element && !!e.target.closest(FIELD);
  if (isEditKey(e as KeyboardEvent, inField)) stop(e);
}

function onEdit(e: Event) {
  if (isOn(e)) stop(e);
}

// handlers stay out, the browser's own default (select a word, allow no drop) stays in
function onHandlerOnly(e: Event) {
  if (isOn(e)) e.stopPropagation();
}

const LISTENERS: [string, (e: Event) => void][] = [
  ['click', onClick],
  ['dblclick', onHandlerOnly],
  ['keydown', onKeydown],
  ['beforeinput', onEdit],
  ['paste', onEdit],
  ['cut', onEdit],
  ['drop', onEdit],
  ['dragstart', onEdit],
  ['dragover', onHandlerOnly],
  ['contextmenu', onHandlerOnly],
];

/** `v-read-only="on"`: stops every edit inside the element; mark a control `data-read-ok` to keep it working. */
export const vReadOnly: Directive<HTMLElement, boolean> = {
  mounted(el, { value }) {
    el.toggleAttribute('data-read-only', !!value);
    for (const [type, fn] of LISTENERS) el.addEventListener(type, fn, true);
  },
  updated(el, { value }) {
    el.toggleAttribute('data-read-only', !!value);
  },
  unmounted(el) {
    for (const [type, fn] of LISTENERS) el.removeEventListener(type, fn, true);
  },
};
