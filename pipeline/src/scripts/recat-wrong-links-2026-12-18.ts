#!/usr/bin/env node
/** One-off (Jamie OK'd 2026-12-18, "All approved"): drop two wrong category links; refuse if it would leave a question with no category. */
import { createSupabaseClient } from '../lib/supabase.js';
const DROPS: Array<[string, string]> = [
  ['In which city is the famous opera house La Scala?', 'italian-cuisine'],
  ['Which 2010 film has Denzel Washington chasing a runaway train?', 'famous-train-journeys'],
];
async function main(): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createSupabaseClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!) as any;
  for (const [text, slug] of DROPS) {
    const { data: qs } = await db.from('questions').select('id').eq('question_text', text).eq('status', 'published');
    if (!qs || qs.length !== 1) throw new Error(`expected 1 live question for "${text}", got ${qs?.length}`);
    const qid = qs[0].id;
    const { data: cat } = await db.from('categories').select('id').eq('slug', slug).single();
    const { data: links } = await db.from('question_categories').select('category_id, categories(slug)').eq('question_id', qid);
    console.log('BEFORE', text.slice(0, 40), (links ?? []).map((r: any) => r.categories?.slug).join(','));
    if ((links ?? []).filter((r: any) => r.category_id !== cat.id).length === 0) throw new Error('refusing: only category');
    const { error } = await db.from('question_categories').delete().eq('question_id', qid).eq('category_id', cat.id);
    if (error) throw new Error(error.message);
    const { data: after } = await db.from('question_categories').select('categories(slug)').eq('question_id', qid);
    console.log('AFTER ', (after ?? []).map((r: any) => r.categories?.slug).join(','));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
