<script setup lang="ts">
/**
 * Image block. Three sources, one tiny pointer in the block either way:
 *   - UPLOAD (M2) → Dropzone → Worker (validate → downscale → WebP → SHA-256) → blob store,
 *                   block keeps `props.attachmentId` (the checksum)
 *   - URL (M3)    → https-validated remote link, block keeps `props.src`
 *   - EMPTY       → placeholder offering both
 *
 * The block NEVER stores bytes (design/media-blocks.md §0) — that's what keeps the `blocks` table,
 * exports and sync payloads small.
 */
import { computed, ref, toRef } from 'vue';
import EditableText from '@/components/primitives/EditableText.vue';
import Dropzone from '@/components/primitives/Dropzone.vue';
import ImageUrlDialog from '@/features/dialogs/ImageUrlDialog.vue';
import { blockService } from '@/services/block.service';
import { attachmentService } from '@/services/attachment.service';
import { useImageSource } from '@/composables/useImageSource';
import { useLiveQuery } from '@/composables/useLiveQuery';
import { useReadOnly } from '@/composables/useReadOnly';
import { deleteWithUndo } from '@/composables/useUndoableDelete';
import AppIcon from '@/components/primitives/AppIcon.vue';
import { MAX_UPLOAD_BYTES, ImageProcessingError } from '@/core/media/imageProcessing';
import { imageLink } from '@/core/media/remoteImages';
import { useNoticeStore } from '@/stores/notice.store';
import { useUiStore } from '@/stores/ui.store';
import { debounce } from '@/utils/debounce';
import { db, type BlockRow } from '@/core/db/schema';

const props = defineProps<{ block: BlockRow }>();

const caption = computed(() => (props.block.props?.caption as string | undefined) ?? '');
const remoteSrc = computed(() => props.block.props?.src as string | undefined);
const attachmentId = computed(() => props.block.props?.attachmentId as string | undefined);
const alt = computed(() => (props.block.props?.alt as string | undefined) ?? caption.value);

// uploaded image → this device's copy, or downloaded from the shared store
const { url: localUrl, state: imageState } = useImageSource(toRef(() => props.block.noteId), attachmentId);
const shownSrc = computed(() => localUrl.value ?? remoteSrc.value);
const waitingForImage = computed(() => !!attachmentId.value && (imageState.value === 'loading' || imageState.value === 'not-uploaded'));

const onServer = useLiveQuery(
  async () => (attachmentId.value ? !!(await db.remote_images.get([props.block.noteId, attachmentId.value])) : false),
  false,
  () => [props.block.noteId, attachmentId.value],
);

const showDialog = ref(false);
const busy = ref(false);
const error = ref('');
const failed = ref(false);
const linking = ref(false);
const notices = useNoticeStore();
const readOnly = useReadOnly();

async function removeBlock() {
  if (ui.editingBlockId === props.block.id) ui.setEditing(null);
  await deleteWithUndo([props.block.id]);
}

async function copyLink() {
  const cs = attachmentId.value;
  if (!cs || linking.value) return;
  linking.value = true;
  try {
    const link = await imageLink(props.block.noteId, cs);
    if ('error' in link) {
      notices.danger(link.error);
      return;
    }
    await navigator.clipboard.writeText(link.url);
    const days = Math.round((link.expiresAt - Date.now()) / 86_400_000);
    notices.info(`Image link copied. Anyone with it can open this image for ${days} days.`);
  } catch {
    notices.danger('Couldn’t copy the image link.');
  } finally {
    linking.value = false;
  }
}

const saveCaption = debounce((text: string) => {
  blockService.updateBlock(props.block.id, { props: { ...props.block.props, caption: text } });
}, 300);

const ui = useUiStore();
// Enter in the caption starts a text line under the image, as on any other block
async function nextLine() {
  saveCaption.flush();
  const id = await blockService.insertAfter(props.block.id, 'paragraph');
  if (id) ui.setFocus(id);
}

async function onFiles(files: File[]) {
  error.value = '';
  failed.value = false;
  busy.value = true;
  try {
    const r = await attachmentService.attachImage(files[0], { noteId: props.block.noteId, blockId: props.block.id });
    const next: Record<string, unknown> = { ...props.block.props, attachmentId: r.checksum, width: r.width, height: r.height };
    delete next.src; // an upload replaces any remote link
    await blockService.updateBlock(props.block.id, { props: next });
  } catch (e) {
    error.value = e instanceof ImageProcessingError ? e.message : 'Couldn’t add that image.';
  } finally {
    busy.value = false;
  }
}

async function setUrl(payload: { src: string; width: number; height: number }) {
  failed.value = false;
  error.value = '';
  const cs = attachmentId.value;
  const next: Record<string, unknown> = { ...props.block.props, src: payload.src, width: payload.width, height: payload.height };
  delete next.attachmentId; // a remote link replaces any upload pointer
  showDialog.value = false;
  await blockService.updateBlock(props.block.id, { props: next });
  if (cs) await attachmentService.detach(props.block.id, cs); // the replaced upload is no longer used here
}

async function clearImage() {
  const cs = attachmentId.value;
  const next = { ...props.block.props };
  delete next.src;
  delete next.attachmentId;
  delete next.width;
  delete next.height;
  await blockService.updateBlock(props.block.id, { props: next });
  if (cs) await attachmentService.detach(props.block.id, cs); // GCs the blob if nothing else uses it
  failed.value = false;
}
</script>

<template>
  <figure class="imgblock">
    <!-- has an image -->
    <template v-if="shownSrc && !failed">
      <div class="frame">
        <img :src="shownSrc" :alt="alt" referrerpolicy="no-referrer" loading="lazy" draggable="false" @error="failed = true" />
        <div class="tools">
          <span v-if="attachmentId && !onServer" class="badge" title="Only on this device until it uploads">on-device</span>
          <button v-if="attachmentId && onServer" title="Copy a link that opens this image" :disabled="linking" @click="copyLink">
            Copy link
          </button>
          <button title="Replace with a URL" @click="showDialog = true">URL</button>
          <button title="Remove image" @click="clearImage">Remove</button>
        </div>
      </div>
    </template>

    <!-- uploaded on another device, not here yet -->
    <div v-else-if="waitingForImage" class="empty pending">
      <div class="busy">
        {{ imageState === 'loading' ? 'Loading image…' : 'This image hasn’t been uploaded yet by the person who added it.' }}
      </div>
    </div>

    <!-- empty / broken -->
    <template v-else>
      <div class="empty" :class="{ broken: failed }">
        <button v-if="!readOnly && !busy" class="drop" title="Delete image block" aria-label="Delete image block" @click="removeBlock">
          <AppIcon name="trash" />
        </button>
        <div v-if="busy" class="busy">Processing image…</div>
        <template v-else>
          <Dropzone
            accept="image/*"
            :max-size="MAX_UPLOAD_BYTES"
            hint="Drop an image here, or click to choose (max 5 MB)"
            @files="onFiles"
            @error="(m) => (error = m)"
          />
          <div class="or">
            <span>or</span>
            <button class="link" @click="showDialog = true">use an image URL</button>
          </div>
        </template>
        <div v-if="failed" class="msg">That image couldn’t be loaded.</div>
        <div v-if="error" class="msg err">{{ error }}</div>
      </div>
    </template>

    <figcaption>
      <EditableText class="cap" :model-value="caption" placeholder="Add a caption" @input="saveCaption" @enter="nextLine" />
    </figcaption>

    <ImageUrlDialog v-if="showDialog" :initial="remoteSrc" @submit="setUrl" @close="showDialog = false" />
  </figure>
</template>

<style scoped>
.imgblock { margin: 6px 0 16px; }

.frame { position: relative; border: 1px solid var(--border); border-radius: var(--r-item); overflow: hidden; background: var(--surface-muted); }
.frame img { display: block; inline-size: 100%; max-block-size: 420px; object-fit: contain; }
.tools { position: absolute; inset-block-start: 8px; inset-inline-end: 8px; display: flex; align-items: center; gap: 6px; opacity: 0; transition: opacity 120ms ease-out; }
.frame:hover .tools { opacity: 1; }
.tools button {
  border: 1px solid var(--border); background: var(--surface); cursor: pointer; border-radius: var(--r-control);
  padding: 4px 9px; font: 600 10.5px var(--font-ui); color: var(--ink-secondary);
}
.tools button:hover { border-color: var(--border-hover); color: var(--ink-body); }
.badge { background: var(--success-tint); color: var(--success-deep); border-radius: var(--r-tag); padding: 3px 7px; font: 700 9.5px var(--font-ui); }

.empty { position: relative; border: 1px solid var(--border); border-radius: var(--r-item); padding: 14px; background: var(--surface-subtle); }
.drop {
  position: absolute; inset-block-start: 6px; inset-inline-end: 6px; z-index: 1;
  display: grid; place-items: center; inline-size: 28px; block-size: 28px;
  border: none; background: none; cursor: pointer; border-radius: var(--r-control);
  color: var(--ink-faint); font-size: 13px; line-height: 0;
}
.drop:hover { background: var(--danger-tint); color: var(--danger-deep); }
.empty.broken { border-color: var(--warn-tint-border); }
.busy { block-size: 120px; display: grid; place-items: center; font: 600 12px var(--font-ui); color: var(--ink-muted); }
.pending .busy { text-align: center; padding-inline: 12px; }
.or { display: flex; align-items: center; justify-content: center; gap: 6px; margin-top: 10px; font: 500 11.5px var(--font-ui); color: var(--ink-faint); }
.link { border: none; background: none; cursor: pointer; font: 600 11.5px var(--font-ui); color: var(--accent); }
.link:hover { text-decoration: underline; }
.msg { margin-top: 10px; text-align: center; font: 500 11.5px var(--font-ui); color: var(--warn-deep); }
.msg.err { color: var(--danger-deep); }

figcaption { margin-top: 7px; }
.cap { font: 600 11.5px var(--font-ui); color: var(--ink-faint); text-align: center; }
</style>
