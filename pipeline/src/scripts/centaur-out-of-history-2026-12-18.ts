#!/usr/bin/env node
/** One-off (Jamie OK'd 2026-12-18): remove the centaur question's History link; keep its other categories. */
import { createSupabaseClient } from '../lib/supabase.js';
const Q = 'c882a6e3-db75-4ec9-811e-3d4fa26190ea';
async function main(): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createSupabaseClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!) as any;
  const { data: cat } = await db.from('categories').select('id').eq('slug', 'history').single();
  const before = await db.from('question_categories').select('category_id, categories(slug)').eq('question_id', Q);
  console.log('BEFORE', (before.data ?? []).map((r: any) => r.categories?.slug).join(','));
  const others = (before.data ?? []).filter((r: any) => r.category_id !== cat.id).length;
  if (others === 0) throw new Error('refusing: History is its only category');
  const { error } = await db.from('question_categories').delete().eq('question_id', Q).eq('category_id', cat.id);
  if (error) throw new Error(error.message);
  const after = await db.from('question_categories').select('categories(slug)').eq('question_id', Q);
  console.log('AFTER', (after.data ?? []).map((r: any) => r.categories?.slug).join(','));
  const { error: e2 } = await db.from('question_feedback').update({ resolved_at: new Date().toISOString(), resolved_note: 'review 2026-12-18: removed from History; stays in Mythical Creatures' })
    .eq('question_id', Q).is('resolved_at', null);
  if (e2) throw new Error(e2.message);
  console.log('feedback resolved');
}
main().catch((e) => { console.error(e); process.exit(1); });
