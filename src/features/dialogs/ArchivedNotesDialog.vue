<script setup lang="ts">
/**
 * ArchivedNotesDialog — "things not in my sidebar live here": **Archived** and **Trash** as two tabs
 * of one dialog (design/dashboard-ux.md §8).
 *
 * Trash used to sit beside Archive in the sidebar footer, which gave a destructive, rarely-used
 * action the same weight as a daily one. One entry + a tab keeps Trash one click away without
 * putting it in your face — and the restore/delete flows are near-identical, so they belong together.
 */
import { ref, computed, watch } from 'vue';
import { useNotesStore } from '@/stores/notes.store';
import { useNoticeStore } from '@/stores/notice.store';
import { noteService } from '@/services/note.service';
import { workspaceService } from '@/services/workspace.service';
import { keepPrivateCopy, requestRestore, type RestoreAsk } from '@/services/memberTrash.service';
import { usePagedList } from '@/composables/usePagedList';
import { filterArchive, pagesWithMatchingLines } from '@/stores/archiveSearch';
import { describeRange, filterByDate, type DateFilter, type DateRange } from '@/stores/archiveDates';
import DatePicker from '@/components/primitives/DatePicker.vue';
import TypeGlyph from '@/components/primitives/TypeGlyph.vue';
import AppIcon from '@/components/primitives/AppIcon.vue';

const props = withDefaults(defineProps<{ initialTab?: 'archived' | 'trash' }>(), { initialTab: 'archived' });
const emit = defineEmits<{ open: [id: string]; openTrashed: [id: string]; close: [] }>();
const notesStore = useNotesStore();
const notices = useNoticeStore();

// a page an admin deleted from a shared project: a member may ask for it back, or keep a read-only copy
const canRestore = (id: string) => notesStore.canAdministerPage(id);
const busyId = ref<string | null>(null);

const ASKED: Record<RestoreAsk, string> = {
  sent: 'Asked the project’s admins to restore it',
  already_asked: 'You’ve already asked; the admins haven’t seen it yet',
  not_deleted: 'It has already been restored',
  is_admin: 'You can restore this page yourself',
  not_found: 'This page is no longer in the project',
  offline: 'Couldn’t reach the server. Try again when you’re online',
};

async function askRestore(id: string) {
  busyId.value = id;
  try {
    const result = await requestRestore(id);
    notices.notify(ASKED[result], result === 'offline' ? 'warning' : 'info', 5000);
  } finally {
    busyId.value = null;
  }
}

async function keepCopy(id: string) {
  busyId.value = id;
  try {
    const copy = await keepPrivateCopy(id);
    const lost = copy.missingImages ? ` ${copy.missingImages} image${copy.missingImages === 1 ? '' : 's'} couldn’t be fetched.` : '';
    notices.notify(`Saved a private, read-only copy in Personal.${lost}`, 'info', 6000, {
      label: 'Open',
      run: () => emit('open', copy.id),
    });
  } catch {
    notices.danger('Couldn’t make a copy of this page');
  } finally {
    busyId.value = null;
  }
}

const tab = ref<'archived' | 'trash'>(props.initialTab);
const confirmId = ref<string | null>(null);
const confirmAll = ref(false);

// archived
function restore(id: string) {
  noteService.unarchiveNote(id);
}
function del(id: string) {
  noteService.deleteNote(id); // archived → trash (still recoverable)
  confirmId.value = null;
}

// trash
function restoreFromTrash(id: string) {
  noteService.restoreNote(id);
}

// restoring a project brings its pages back with it — see `workspaceService.restoreProject`
function restoreProject(id: string) {
  void workspaceService.restoreProject(id);
}
function purge(id: string) {
  noteService.purgeNote(id);
  confirmId.value = null;
}
async function purgeProject(id: string) {
  confirmId.value = null;
  await workspaceService.purgeProject(id);
}
// projects first: purging one takes its pages with it, so they are not purged twice
async function emptyAll() {
  for (const p of [...notesStore.trashedProjects]) await workspaceService.purgeProject(p.id);
  for (const n of purgeable.value) await noteService.purgeNote(n.id);
  confirmAll.value = false;
}
const trashCount = computed(() => notesStore.archiveCounts.trash);
// pages someone else's admin deleted stay until that admin deletes them forever
const purgeable = computed(() => notesStore.trashedNotes.filter((n) => canRestore(n.id)));
const emptyCount = computed(() => notesStore.trashedProjects.length + purgeable.value.length);
const when = (ts?: number | null) => (ts ? new Date(ts).toLocaleDateString() : '');

// search and dates filter the whole list before paging, so a match far down shows straight away
const query = ref('');
const range = ref<DateRange>('any');
const from = ref<string | undefined>();
const to = ref<string | undefined>();
const dates = computed<DateFilter>(() => ({ range: range.value, from: from.value, to: to.value }));
const lineHits = computed(() => pagesWithMatchingLines(query.value));
const archivedFound = computed(() =>
  filterByDate(filterArchive(notesStore.archivedNotes, query.value, (n) => n.title, lineHits.value), dates.value, (n) => n.updatedAt),
);
const trashedFound = computed(() =>
  filterByDate(filterArchive(notesStore.trashedNotes, query.value, (n) => n.title, lineHits.value), dates.value, (n) => n.deletedAt),
);
const projectsFound = computed(() =>
  filterByDate(filterArchive(notesStore.trashedProjects, query.value, (p) => p.name), dates.value, (p) => p.deletedAt),
);
const searching = computed(() => !!query.value.trim());
const rangeText = computed(() => describeRange(dates.value));
const filtering = computed(() => searching.value || !!rangeText.value);

const noMatch = computed(() => {
  const q = query.value.trim();
  const tail = rangeText.value ? ` ${rangeText.value}` : '';
  if (tab.value === 'archived') return `No archived pages${q ? ` match “${q}”` : ''}${tail}.`;
  return `Nothing in the Trash${q ? ` matches “${q}”` : ''}${tail}.`;
});
const clearLabel = computed(() => (searching.value && rangeText.value ? 'Clear search and dates' : searching.value ? 'Clear search' : 'Clear dates'));
function clearFilters() {
  query.value = '';
  range.value = 'any';
  from.value = undefined;
  to.value = undefined;
}
const tabHasRows = computed(() =>
  tab.value === 'archived' ? notesStore.archivedNotes.length > 0 : notesStore.trashedNotes.length + notesStore.trashedProjects.length > 0,
);

// trashed projects are few and stay above the pages, so only the page lists are paged
const { visible: archivedShown, hasMore: archivedMore, reset: resetArchived, sentinel: archivedEnd } = usePagedList(() => archivedFound.value);
const { visible: trashedShown, hasMore: trashedMore, reset: resetTrashed, sentinel: trashedEnd } = usePagedList(() => trashedFound.value);

function resetPages() {
  resetArchived();
  resetTrashed();
}
watch([query, dates], resetPages);

function switchTab(t: 'archived' | 'trash') {
  tab.value = t;
  confirmId.value = null;
  confirmAll.value = false;
  resetPages();
}
</script>

<template>
  <div class="scrim" @click.self="emit('close')" @keydown.esc="emit('close')">
    <div class="dialog" :class="{ tall: tabHasRows && range === 'custom' }" role="dialog" aria-modal="true" aria-label="Archive">
      <header class="head">
        <div>
          <h2>Archive</h2>
          <p>Pages that aren’t in your sidebar live here — archived or deleted.</p>
        </div>
        <button class="x" aria-label="Close" @click="emit('close')"><AppIcon name="close" /></button>
      </header>

      <div class="tabs" role="tablist">
        <button :class="{ on: tab === 'archived' }" role="tab" @click="switchTab('archived')">
          Archived <span class="n">{{ notesStore.archiveCounts.archived }}</span>
        </button>
        <button :class="{ on: tab === 'trash' }" role="tab" @click="switchTab('trash')">
          Trash <span class="n">{{ trashCount }}</span>
        </button>
      </div>

      <div v-if="tabHasRows" class="filters">
        <div class="search">
          <input
            v-model="query"
            type="search"
            :placeholder="tab === 'archived' ? 'Search archived pages' : 'Search the Trash'"
            :aria-label="tab === 'archived' ? 'Search archived pages' : 'Search the Trash'"
          />
          <button v-if="searching" class="clear" aria-label="Clear search" @click="query = ''"><AppIcon name="close" :size="12" /></button>
        </div>
        <select
          v-model="range"
          class="range-pick"
          :title="tab === 'archived' ? 'By the date a page last changed' : 'By the date it was deleted'"
          aria-label="Filter by date"
        >
          <option value="any">Any time</option>
          <option value="7d">Last 7 days</option>
          <option value="30d">Last 30 days</option>
          <option value="year">This year</option>
          <option value="custom">Custom range</option>
        </select>
      </div>
      <div v-if="tabHasRows && range === 'custom'" class="custom">
        <span>From</span>
        <DatePicker v-model="from" placeholder="Any date" />
        <span>to</span>
        <DatePicker v-model="to" placeholder="Any date" />
      </div>

      <!-- ARCHIVED -->
      <div v-if="tab === 'archived'" class="list">
        <div v-if="!notesStore.archivedNotes.length" class="empty">Nothing archived yet.</div>
        <div v-else-if="filtering && !archivedFound.length" class="empty">
          {{ noMatch }}
          <button class="clear-link" @click="clearFilters">{{ clearLabel }}</button>
        </div>
        <div v-for="n in archivedShown" :key="n.id" class="row">
          <TypeGlyph :type="n.type" :size="16" />
          <button class="title" @click="emit('open', n.id)">{{ n.title }}</button>
          <div class="actions" v-if="confirmId !== n.id">
            <button class="act" @click="restore(n.id)">Restore</button>
            <button class="act danger" @click="confirmId = n.id">Delete</button>
          </div>
          <div class="actions" v-else>
            <span class="q">Move to trash?</span>
            <button class="act" @click="confirmId = null">Cancel</button>
            <button class="act yes" @click="del(n.id)">Delete</button>
          </div>
        </div>
        <div v-if="archivedMore" ref="archivedEnd" class="more" aria-hidden="true" />
      </div>

      <!-- TRASH -->
      <div v-else class="list">
        <div v-if="!notesStore.trashedNotes.length && !notesStore.trashedProjects.length" class="empty">Trash is empty.</div>
        <div v-else-if="filtering && !trashedFound.length && !projectsFound.length" class="empty">
          {{ noMatch }}
          <button class="clear-link" @click="clearFilters">{{ clearLabel }}</button>
        </div>

        <!-- Projects first: a deleted project explains why the pages under it are here, and
             restoring it brings them back in one action rather than one row at a time. -->
        <div v-for="p in projectsFound" :key="p.id" class="row">
          <span class="proj-glyph" aria-hidden="true" />
          <div class="who">
            <span class="title as-text">{{ p.name }}</span>
            <span class="when">Project · {{ p.pages }} {{ p.pages === 1 ? 'page' : 'pages' }} · deleted {{ when(p.deletedAt) }}</span>
          </div>
          <div class="actions" v-if="confirmId !== p.id">
            <button class="act" @click="restoreProject(p.id)">Restore</button>
            <button class="act danger" @click="confirmId = p.id">Delete forever</button>
          </div>
          <div class="actions" v-else>
            <span class="q">Delete it and its pages permanently?</span>
            <button class="act" @click="confirmId = null">Cancel</button>
            <button class="act yes" @click="purgeProject(p.id)">Delete</button>
          </div>
        </div>

        <div v-for="n in trashedShown" :key="n.id" class="row">
          <TypeGlyph :type="n.type" :size="16" />
          <div class="who">
            <button v-if="canRestore(n.id)" class="title" @click="emit('openTrashed', n.id)">{{ n.title }}</button>
            <span v-else class="title as-text">{{ n.title }}</span>
            <span class="when">Deleted {{ when(n.deletedAt) }}<template v-if="!canRestore(n.id)"> by an admin</template></span>
          </div>
          <div class="actions" v-if="!canRestore(n.id)">
            <button class="act" :disabled="busyId === n.id" @click="askRestore(n.id)">Ask to restore</button>
            <button class="act" :disabled="busyId === n.id" title="A copy in Personal that only you can see, and only read" @click="keepCopy(n.id)">Keep a private copy</button>
          </div>
          <div class="actions" v-else-if="confirmId !== n.id">
            <button class="act" @click="restoreFromTrash(n.id)">Restore</button>
            <button class="act danger" @click="confirmId = n.id">Delete forever</button>
          </div>
          <div class="actions" v-else>
            <span class="q">Permanently?</span>
            <button class="act" @click="confirmId = null">Cancel</button>
            <button class="act yes" @click="purge(n.id)">Delete</button>
          </div>
        </div>
        <div v-if="trashedMore" ref="trashedEnd" class="more" aria-hidden="true" />
      </div>

      <footer v-if="tab === 'trash' && emptyCount" class="foot">
        <template v-if="!confirmAll">
          <button class="empty-btn" @click="confirmAll = true">Empty trash</button>
        </template>
        <template v-else>
          <span class="q">Delete all {{ emptyCount }} permanently?</span>
          <button class="act" @click="confirmAll = false">Cancel</button>
          <button class="act yes" @click="emptyAll">Delete all</button>
        </template>
      </footer>
    </div>
  </div>
</template>

<style scoped>
/* a project in the Trash reads as a container, not as one of the three page types */
.proj-glyph { inline-size: 16px; block-size: 13px; border-radius: 3px; background: var(--accent-tint); border: 1.6px solid var(--accent); border-block-start-width: 4px; flex: none; }
.title.as-text { cursor: default; }
.scrim { position: fixed; inset: 0; z-index: 120; display: grid; place-items: center; background: var(--scrim); backdrop-filter: blur(3px); padding: 24px; }
.dialog { inline-size: min(560px, 100%); max-block-size: 82vh; display: flex; flex-direction: column; overflow: hidden; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-modal); box-shadow: var(--sh-modal); }
.head { display: flex; align-items: flex-start; gap: 12px; padding: 22px 24px 16px; border-bottom: 1px solid var(--border); }
.head h2 { font: 800 18px var(--font-ui); color: var(--ink); margin: 0; }
.head p { font: 400 12.5px/1.6 var(--font-ui); color: var(--ink-muted); margin: 5px 0 0; }
.x { margin-inline-start: auto; border: none; background: none; cursor: pointer; font-size: 14px; color: var(--ink-faint); padding: 4px; }
.x:hover { color: var(--ink-body); }

.tabs { display: flex; gap: 4px; padding: 10px 14px 0; border-bottom: 1px solid var(--border); }
.tabs button { display: inline-flex; align-items: center; gap: 6px; border: none; background: none; cursor: pointer; padding: 8px 12px; border-radius: var(--r-nav) var(--r-nav) 0 0; font: 600 12px var(--font-ui); color: var(--ink-faint); border-bottom: 2px solid transparent; margin-bottom: -1px; }
.tabs button:hover { color: var(--ink-secondary); }
.tabs button.on { color: var(--accent-deep); border-bottom-color: var(--accent); }
.tabs .n { font: 700 10px 'JetBrains Mono'; background: var(--surface-muted); border-radius: var(--r-bar); padding: 2px 5px; }
.tabs button.on .n { background: var(--accent-tint); }

/* name on top, "deleted …" underneath */
.who { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; }
.who .title { flex: none; max-inline-size: 100%; padding: 0; }
.when { font: 500 11px/1.3 var(--font-ui); color: var(--ink-faint); }
.foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 12px 20px; border-top: 1px solid var(--border); }
.empty-btn { border: none; background: none; cursor: pointer; font: 600 11.5px var(--font-ui); color: var(--danger); }
.empty-btn:hover { text-decoration: underline; }

.list { overflow-y: auto; padding: 10px; flex: 1; }
/* room below the custom range for the date picker's calendar, which the dialog would clip */
.dialog.tall { min-block-size: min(520px, 82vh); }
.filters { display: flex; gap: 8px; padding: 10px 14px 0; }
.search { position: relative; flex: 1; min-inline-size: 0; }
.range-pick { flex: none; padding: 6px 8px; border: 1px solid var(--border-strong); border-radius: var(--r-control); background: var(--surface); font: 600 12px var(--font-ui); color: var(--ink-muted); cursor: pointer; }
.range-pick:focus { outline: none; border-color: var(--accent); }
.custom { display: flex; align-items: center; gap: 8px; padding: 8px 14px 0; font: 500 12px var(--font-ui); color: var(--ink-muted); }
.custom :deep(.dp) { flex: 1; }
.custom :deep(.trigger) { border-color: var(--border-strong); font: 500 12px var(--font-ui); color: var(--ink-body); }
.search input { inline-size: 100%; box-sizing: border-box; padding: 7px 30px 7px 10px; border: 1px solid var(--border-strong); border-radius: var(--r-control); background: var(--surface); font: 500 12.5px var(--font-ui); color: var(--ink-body); }
.search input::placeholder { color: var(--ink-faint); }
.search input:focus { outline: none; border-color: var(--accent); }
.search input::-webkit-search-cancel-button { display: none; }
.clear { position: absolute; inset-inline-end: 6px; inset-block: 0; display: grid; place-items: center; border: none; background: none; cursor: pointer; padding: 4px; color: var(--ink-faint); }
.clear:hover { color: var(--ink-body); }
.clear-link { display: block; margin: 8px auto 0; border: none; background: none; cursor: pointer; font: 600 12px var(--font-ui); color: var(--accent-deep); }
.clear-link:hover { text-decoration: underline; }
.more { block-size: 1px; }
.empty { padding: 28px; text-align: center; font: 500 13px var(--font-ui); color: var(--ink-faint); }
.row { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-radius: var(--r-item); }
.row:hover { background: var(--surface-subtle); }
.title { flex: 1; min-inline-size: 0; text-align: start; border: none; background: none; cursor: pointer; font: 500 13px var(--font-ui); color: var(--ink-body); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.title:hover { color: var(--accent-deep); }
.actions { display: flex; align-items: center; gap: 6px; }
.q { font: 500 11.5px var(--font-ui); color: var(--ink-muted); }
.act { border: 1px solid var(--border-strong); background: var(--surface); cursor: pointer; border-radius: var(--r-control); padding: 5px 10px; font: 600 11px var(--font-ui); color: var(--ink-muted); }
.act:hover { border-color: var(--border-hover); color: var(--ink-body); }
.act.danger { color: var(--danger); }
.act:disabled { opacity: 0.5; cursor: default; }
.act.yes { border: none; background: var(--danger); color: #fff; }
</style>
