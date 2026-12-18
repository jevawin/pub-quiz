#!/usr/bin/env node
/** One-off (Jamie OK'd 2026-12-18, "your picks"): mythology questions lose their direct History link; they keep every other category.
 *  Also resolves the open mythology feedback. Prints the removed (question_id) list for undo. */
import { createSupabaseClient } from '../lib/supabase.js';
const FEEDBACK = ['ac5fa39c-af07-4065-8097-947a70d7c4f4', '239e9f99-e47a-4033-b33d-97226388d43a', 'f443e9eb-d8f7-42e9-b717-83ef43603fde', 'e995aa43-69c1-4690-b228-93fba5641298'];
async function main(): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createSupabaseClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!) as any;
  const { data: cats, error: ce } = await db.from('categories').select('id, slug, parent_id').range(0, 9999);
  if (ce) throw new Error(ce.message);
  const root = cats.find((c: any) => c.slug === 'mythology');
  const history = cats.find((c: any) => c.slug === 'history');
  if (!root || !history) throw new Error('missing mythology/history');
  const myth = new Set<string>([root.id]);
  for (let grew = true; grew;) { grew = false; for (const c of cats) if (c.parent_id && myth.has(c.parent_id) && !myth.has(c.id)) { myth.add(c.id); grew = true; } }
  const qids = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('question_categories').select('question_id').in('category_id', [...myth]).range(from, from + 999);
    if (error) throw new Error(error.message);
    data.forEach((r: any) => qids.add(r.question_id));
    if (data.length < 1000) break;
  }
  const ids = [...qids]; const victims: string[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from('question_categories').select('question_id, questions!inner(status)')
      .eq('category_id', history.id).eq('questions.status', 'published').in('question_id', ids.slice(i, i + 200));
    if (error) throw new Error(error.message);
    data.forEach((r: any) => victims.push(r.question_id));
  }
  console.log(`myth cats ${myth.size}, myth questions ${ids.length}, published with History link ${victims.length}`);
  if (victims.length > 80) throw new Error('refusing: more than expected (~55)');
  console.log('UNDO-IDS', JSON.stringify(victims));
  for (let i = 0; i < victims.length; i += 100) {
    const { error } = await db.from('question_categories').delete().eq('category_id', history.id).in('question_id', victims.slice(i, i + 100));
    if (error) throw new Error(error.message);
  }
  const { count } = await db.from('question_categories').select('*', { count: 'exact', head: true }).eq('category_id', history.id).in('question_id', victims);
  console.log('remaining History links on them:', count);
  const { error: fe } = await db.from('question_feedback').update({ resolved_at: new Date().toISOString(), resolved_note: '2026-12-18: Mythology is now its own category (Greek myth moved out of History); Religion split out' })
    .in('id', FEEDBACK).is('resolved_at', null);
  if (fe) throw new Error(fe.message);
  console.log('feedback resolved');
}
main().catch((e) => { console.error(e); process.exit(1); });
