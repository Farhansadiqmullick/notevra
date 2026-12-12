// Editing an archived task brings it back: any change but the archive flag itself clears the flag.
import type { BlockRow } from '@/core/db/schema';

type Patch = Partial<Pick<BlockRow, 'text' | 'checked' | 'props' | 'position'>>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function otherPropsChanged(before: Record<string, unknown>, after: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  keys.delete('archived');
  for (const k of keys) if (!same(before[k], after[k])) return true;
  return false;
}

// the patch to write; moving a task (position) doesn't count as editing it
export function reviveIfEdited(existing: BlockRow, patch: Patch): Patch {
  if (existing.props?.archived !== 1) return patch;
  const before = existing.props;
  const edited =
    (patch.text !== undefined && patch.text !== existing.text) ||
    (patch.checked !== undefined && patch.checked !== existing.checked) ||
    (patch.props !== undefined && patch.props.archived === 1 && otherPropsChanged(before, patch.props));
  if (!edited) return patch;
  const { archived: _dropped, ...props } = patch.props ?? before;
  return { ...patch, props };
}
