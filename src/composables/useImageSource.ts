import { ref, watch, onScopeDispose, type Ref } from 'vue';
import { storage } from '@/core/media/storage';
import { downloadImage } from '@/core/media/remoteImages';
import { syncEngine } from '@/core/sync';

export type ImageSourceState = 'none' | 'loading' | 'ready' | 'not-uploaded';

// local bytes first; otherwise download them, retrying after each sync round while still missing
export function useImageSource(noteId: Ref<string>, checksum: Ref<string | undefined>) {
  const url = ref<string | null>(null);
  const state = ref<ImageSourceState>('none');
  let disposed = false;

  function release() {
    if (url.value) URL.revokeObjectURL(url.value);
    url.value = null;
  }

  async function resolve() {
    const cs = checksum.value;
    const note = noteId.value;
    if (!cs) {
      release();
      state.value = 'none';
      return;
    }
    if (state.value !== 'not-uploaded') state.value = 'loading';

    let next = await storage.url(cs);
    if (!next) {
      const result = await downloadImage(note, cs);
      if (result === 'ok') next = await storage.url(cs);
    }
    // the block may have changed image, or unmounted, while we awaited
    if (disposed || checksum.value !== cs || noteId.value !== note) {
      if (next) URL.revokeObjectURL(next);
      return;
    }
    release();
    url.value = next;
    state.value = next ? 'ready' : 'not-uploaded';
  }

  watch([noteId, checksum], () => void resolve(), { immediate: true });

  const stop = syncEngine.onChange(() => {
    if (syncEngine.state === 'idle' && state.value === 'not-uploaded') void resolve();
  });

  onScopeDispose(() => {
    disposed = true;
    stop();
    release();
  });

  return { url, state };
}
