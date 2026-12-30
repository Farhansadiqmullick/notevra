// Your own order of the sidebar's projects: kept on this device, and carried between your devices.
import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { isAuthConfigured, supabase } from '@/core/auth/supabase';
import { logger } from '@/core/logging/logger';
import { useAuthStore } from './auth.store';

const log = logger.scoped('projectOrder');
const TABLE = 'project_orders';

interface Saved { ids: string[]; unsent: boolean }

function read(key: string): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '') as Saved;
    return { ids: Array.isArray(saved.ids) ? saved.ids : [], unsent: !!saved.unsent };
  } catch {
    return { ids: [], unsent: false };
  }
}

export const useProjectOrderStore = defineStore('projectOrder', () => {
  const auth = useAuthStore();
  const ids = ref<string[]>([]);
  let unsent = false;

  const key = () => `notevra.projectOrder.${auth.user?.id ?? 'local'}`;
  const save = () => {
    try {
      localStorage.setItem(key(), JSON.stringify({ ids: ids.value, unsent }));
    } catch {
      // storage is full or blocked: the order still holds until reload
    }
  };

  // an order made offline goes up first; otherwise the server's copy wins
  async function sync(): Promise<void> {
    const user = auth.user?.id;
    if (!isAuthConfigured || !supabase || !user) return;
    if (unsent) {
      const sending = ids.value;
      const { error } = await supabase
        .from(TABLE)
        .upsert({ user_id: user, project_ids: sending, updated_at: new Date().toISOString() });
      if (error) return log.warn('could not save the project order', { detail: error.message });
      // moved again, or signed out, while that was on its way
      if (auth.user?.id !== user || ids.value !== sending) return;
      unsent = false;
      return save();
    }
    const { data, error } = await supabase.from(TABLE).select('project_ids').eq('user_id', user).maybeSingle();
    if (error) return log.warn('could not read the project order', { detail: error.message });
    if (!data || unsent || auth.user?.id !== user) return;
    ids.value = data.project_ids as string[];
    save();
  }

  /** `visible` is what the sidebar shows; ids it doesn't show are kept, at the end. */
  function setOrder(visible: string[]): void {
    const shown = new Set(visible);
    ids.value = [...visible, ...ids.value.filter((id) => !shown.has(id))];
    unsent = true;
    save();
    void sync();
  }

  watch(
    () => auth.user?.id,
    () => {
      const saved = read(key());
      ids.value = saved.ids;
      unsent = saved.unsent;
      void sync();
    },
    { immediate: true },
  );
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void sync(); });
    window.addEventListener('online', () => void sync());
  }

  return { ids, setOrder, sync };
});
