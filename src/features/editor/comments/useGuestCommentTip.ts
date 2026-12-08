// The first time a guest opens a project page on this device, say how to comment; once, then never again.
import { watch } from 'vue';
import { useNoticeStore } from '@/stores/notice.store';

const KEY = 'notevra.tip.guestComments';
const TIP_MS = 9000;

export function useGuestCommentTip(isGuestPage: () => boolean) {
  const notices = useNoticeStore();
  watch(
    isGuestPage,
    (yes) => {
      if (!yes || localStorage.getItem(KEY)) return;
      localStorage.setItem(KEY, '1');
      const touch = window.matchMedia('(hover: none)').matches;
      notices.info(
        touch
          ? 'You can comment here: press and hold a line, or use Comments at the top.'
          : 'You can comment here: hover a line and click Comment in the margin, or use Comments at the top.',
        TIP_MS,
      );
    },
    { immediate: true },
  );
}
