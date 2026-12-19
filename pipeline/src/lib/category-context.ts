// 999.24/999.25 (2026-12-18): give the generator the category's PATH and DESCRIPTION, not just its name.
// Display names were shortened (e.g. eponyms › "Clothing"), so a bare name is ambiguous on its own.
import type { TypedSupabaseClient } from './supabase.js';
import { log } from './logger.js';

export type CategoryContext = { path: string; description: string | null };

/** Map category id → "Root › … › Name" + description. Fails open to an empty map (prompt falls back to the name). */
export async function loadCategoryContext(supabase: TypedSupabaseClient): Promise<Map<string, CategoryContext>> {
  const out = new Map<string, CategoryContext>();
  try {
    const { data, error } = await supabase.from('categories').select('id, name, parent_id, description');
    if (error || !data) throw error ?? new Error('no data');
    const rows = data as Array<{ id: string; name: string; parent_id: string | null; description: string | null }>;
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const r of rows) {
      const names: string[] = [];
      let cur: typeof r | undefined = r;
      for (let guard = 0; cur && guard < 10; guard++) {
        names.unshift(cur.name);
        cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
      }
      const d = (r.description ?? '').trim();
      out.set(r.id, { path: names.join(' › '), description: d || null });
    }
  } catch (e) {
    log('warn', 'category context unavailable; prompts use the bare name', { error: (e as Error)?.message });
  }
  return out;
}
