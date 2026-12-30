// Drag a project header up or down the sidebar, or press ⌥↑ / ⌥↓ on it.
import { ref } from 'vue';
import type { SidebarGroup } from '@/types/models';
import { moveNextTo } from '@/core/projectOrder';

export function useProjectDrag(groups: () => SidebarGroup[], reorder: (ids: string[]) => void) {
  const dragging = ref<string | null>(null);
  const over = ref<{ id: string; after: boolean } | null>(null);
  const projectIds = () => groups().filter((g) => !g.personal).map((g) => g.id);

  function onDragStart(g: SidebarGroup, e: DragEvent) {
    dragging.value = g.id;
    e.dataTransfer?.setData('text/plain', g.name); // Firefox starts no drag without data
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  }
  // the whole section is the target, so an open project's pages count as part of it
  function onDragOver(g: SidebarGroup, e: DragEvent) {
    if (!dragging.value || g.personal) return;
    e.preventDefault();
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    over.value = { id: g.id, after: e.clientY > box.top + box.height / 2 };
  }
  function onDrop(e: DragEvent) {
    if (!dragging.value) return;
    e.preventDefault();
    if (over.value && over.value.id !== dragging.value) {
      reorder(moveNextTo(projectIds(), dragging.value, over.value.id, over.value.after));
    }
    endDrag();
  }
  function endDrag() {
    dragging.value = null;
    over.value = null;
  }

  function step(g: SidebarGroup, by: -1 | 1) {
    if (g.personal) return;
    const ids = projectIds();
    const target = ids[ids.indexOf(g.id) + by];
    if (target) reorder(moveNextTo(ids, g.id, target, by === 1));
  }

  const dropClass = (id: string) =>
    over.value?.id === id && dragging.value !== id ? (over.value.after ? 'drop-after' : 'drop-before') : '';

  return { dragging, dropClass, onDragStart, onDragOver, onDrop, endDrag, step };
}
