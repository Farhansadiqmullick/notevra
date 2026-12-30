// Pure ordering for the sidebar's projects.

/** Known ids first in their saved order; anything new keeps its place after them. */
export function applyOrder<T extends { id: string }>(items: T[], order: string[]): T[] {
  const rank = new Map(order.map((id, i) => [id, i]));
  const at = (id: string) => rank.get(id) ?? order.length;
  return [...items].sort((a, b) => at(a.id) - at(b.id));
}

/** Put `id` just before or after `target`. */
export function moveNextTo(ids: string[], id: string, target: string, after: boolean): string[] {
  if (id === target) return ids;
  const rest = ids.filter((x) => x !== id);
  const at = rest.indexOf(target);
  if (at < 0) return ids;
  rest.splice(after ? at + 1 : at, 0, id);
  return rest;
}
