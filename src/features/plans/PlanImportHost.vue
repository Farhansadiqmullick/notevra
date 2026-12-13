<script setup lang="ts">
// Adds a Brief to Plan plan to Notevra: already kept? remind; else sign in, fetch, pick a place, write.
import { onMounted, ref, watch } from 'vue';
import KeepAsPageDialog from '@/features/dialogs/KeepAsPageDialog.vue';
import { useAuthStore } from '@/stores/auth.store';
import { useUiStore } from '@/stores/ui.store';
import { useNoticeStore } from '@/stores/notice.store';
import { useNotesStore } from '@/stores/notes.store';
import { fetchPlan, findKept, keepPlan, slugFrom } from '@/services/planImport.service';
import type { BriefPlan } from '@/core/plans/planBlocks';
import type { PageType } from '@/types/models';
import { planRequest, rememberForSignIn, takePlanFromUrl, takeRemembered } from './planRequest';

const emit = defineEmits<{ open: [noteId: string] }>();

const auth = useAuthStore();
const ui = useUiStore();
const notices = useNoticeStore();
const notesStore = useNotesStore();

const picking = ref<BriefPlan | null>(null);
let waitingForSignIn: string | null = null;

const whenAuthReady = () =>
  new Promise<void>((resolve) => {
    if (auth.ready) return resolve();
    const stop = watch(() => auth.ready, (ready) => {
      if (!ready) return;
      stop();
      resolve();
    });
  });

function askToSignIn(slug: string) {
  waitingForSignIn = slug;
  rememberForSignIn(slug);
  notices.info('Sign in to add this plan to Notevra.', 6000);
  ui.openAuth('signin');
}

async function add(input: string) {
  const slug = slugFrom(input);
  if (!slug) return void notices.danger('That isn’t a Brief to Plan link.');

  const kept = await findKept(slug);
  if (kept) {
    notices.notify(`Already in “${kept.title}” · ${kept.place}`, 'info', 8000, { label: 'Open', run: () => emit('open', kept.noteId) });
    return;
  }

  await whenAuthReady();
  if (!auth.signedIn) return askToSignIn(slug);

  const got = await fetchPlan(slug);
  if (got.kind === 'signin') return askToSignIn(slug);
  if (got.kind === 'missing') return void notices.danger('This plan isn’t ready yet, or it was removed from Brief to Plan.', 8000);
  if (got.kind === 'failed') return void notices.danger('Couldn’t load the plan. Try again in a few minutes.');
  picking.value = got.plan;
}

async function keep(page: { title: string; type: PageType; workspaceId: string }) {
  const plan = picking.value;
  picking.value = null;
  if (!plan) return;
  // a second tab or device may have kept it while the dialog was open
  const kept = await findKept(plan.slug);
  if (kept) return void notices.info(`Already in “${kept.title}” · ${kept.place}`);
  try {
    const id = await keepPlan(plan, page);
    const place = notesStore.workspaces.find((w) => w.id === page.workspaceId);
    notices.info(`Added “${page.title}” to ${place?.kind === 'personal' ? 'Personal' : (place?.name ?? 'Notevra')}.`);
    emit('open', id);
  } catch {
    notices.danger('Couldn’t add this plan.');
  }
}

watch(planRequest, (input) => {
  if (!input) return;
  planRequest.value = null;
  void add(input);
});

watch(
  () => auth.signedIn,
  (signedIn) => {
    if (!signedIn || !waitingForSignIn) return;
    const slug = waitingForSignIn;
    waitingForSignIn = null;
    takeRemembered();
    void add(slug);
  },
);

onMounted(() => {
  const slug = takePlanFromUrl() ?? takeRemembered();
  if (slug) void add(slug);
});
</script>

<template>
  <KeepAsPageDialog
    v-if="picking"
    heading="Add this plan to Notevra"
    blurb="The plan from Brief to Plan becomes a page you can edit: summary, phases with their tasks, questions and the flow."
    :initial-title="picking.title"
    verb="Add as"
    @keep="keep"
    @close="picking = null"
  />
</template>
