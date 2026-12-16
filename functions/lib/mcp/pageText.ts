// The write behind set_page_text: a page's main Text area ends up holding exactly the given text.
import type { SupabaseClient } from '@supabase/supabase-js';
import { push, fail, NotevraError, ConflictError } from './notevra';
import { BLOCK_COLUMNS, payloadOf, type BlockRow } from './tasks';

export type PageTextOutcome = 'updated' | 'created' | 'unchanged';

/** Replaces the text of the page's first top-level Text area, or adds one above the first line. Retries once on a clash. */
export async function setPageText(
  db: SupabaseClient,
  device: string,
  pageId: string,
  text: string,
): Promise<{ title: string; outcome: PageTextOutcome }> {
  for (let attempt = 0; ; attempt++) {
    const note = await db.from('notes').select('title').eq('id', pageId).is('deleted_at', null).maybeSingle();
    if (note.error) fail('Couldn’t read the page', note.error);
    if (!note.data) throw new NotevraError('No such page, or you can’t see it.');
    const title = (note.data as { title: string }).title;

    const top = await db.from('blocks').select(BLOCK_COLUMNS).eq('note_id', pageId).is('parent_block', null).is('deleted_at', null).order('position');
    if (top.error) fail('Couldn’t read the page', top.error);
    const rows = top.data as BlockRow[];
    const area = rows.find((b) => b.type === 'textarea');

    try {
      if (area) {
        if (area.text === text) return { title, outcome: 'unchanged' };
        await push(db, device, [{
          id: crypto.randomUUID(), entity: 'block', entityId: area.id, type: 'UpdateBlock', version: area.version + 1,
          payload: payloadOf({ ...area, text }),
        }]);
        return { title, outcome: 'updated' };
      }
      const position = rows.length ? rows[0]!.position - 1 : 1;
      await push(db, device, [{
        id: crypto.randomUUID(), entity: 'block', entityId: crypto.randomUUID(), type: 'CreateBlock', version: 1,
        payload: { note_id: pageId, parent_block: null, position, type: 'textarea', text, checked: false, props: {} },
      }]);
      return { title, outcome: 'created' };
    } catch (e) {
      if (e instanceof ConflictError && attempt === 0) continue;
      throw e;
    }
  }
}
