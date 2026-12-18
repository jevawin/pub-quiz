#!/usr/bin/env node
/**
 * One-off record of the 2026-12-18 feedback review (Jamie said "all" to fixes 1-13). Verifies the question edits
 * landed, then resolves the feedback rows they answer. Leaves open: the centaur (category move pending) and the
 * category-structure comments (maths / mythology / religion split), which go to the category review.
 *   --dry-run  print what it would resolve
 */
import { createSupabaseClient } from '../lib/supabase.js';

const LIVE_NOTES: Record<string, string> = {
  '2b2f1bb2-b12a-4598-9e08-64616e273a70': 'fun fact added',
  '68490f1e-bcaa-4a8f-bfe2-5bd49ace7c6f': 'has a fun fact now',
  '8130305e-690c-43f9-a6b1-d8cec2346bcc': 'fun fact added',
  '73a5b348-ba7e-464d-8425-04b6f5d1a47f': 'fun fact added; already in Mathematics',
  '7e036fe4-f738-4725-91b9-6aceeb20cea8': 'reworded to "first names"',
  'd8ce8c9b-7cfb-4cf0-bf4a-954cb5524c85': 'hidden: too obscure',
  'd21ea39b-9440-41b8-aee0-637d06081a6a': 'has a fun fact now',
  'd7dcaa25-274d-4be1-b242-ad2e36a745c3': 'fun fact added',
  '67201b82-aaff-40db-97f1-2802825335f7': 'explanation added (the line is from Gone with the Wind)',
  '8c90de0c-8e55-4329-8fff-190f678923bc': 'marked easy',
  'e648a3b6-b121-47e1-9e55-bae70921df41': 'fun fact replaced (poisson d\'avril)',
  '7a4e596e-9e65-4118-bd60-17b3780e1831': 'hidden: too US-centric',
  '7e323a3d-332a-46bd-929c-d43e258e4efb': 'categories already company names / famous duos, not technology',
  '76568e37-383e-495c-b434-36493bc9fac3': 'app now lists Religion and Mythology (plus 3 other missing top categories)',
  'f614a08b-baf0-457f-b43b-4a5e97f43633': 'hidden: answer can be found by counting letters',
  'e621be58-9a95-4659-a3fc-beedfa65552a': 'fun fact added',
  '0dfa4c5a-f17d-46fa-b18f-f4ffc0fc8591': 'reworded to name Calvin and Hobbes; fun fact added',
};
const KEEP_OPEN_QUESTIONS = new Set(['c882a6e3-db75-4ec9-811e-3d4fa26190ea', '6e75e842-7754-436b-80f5-8e6dabffbe53']);
const CATEGORY_TALK = /math|mytholog|myths/i;

async function main(): Promise<void> {
  const dry = process.argv.includes('--dry-run');
  const db = createSupabaseClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  // verify the edits landed
  const { data: chk } = await db.from('questions').select('id, status, question_text, fun_fact, explanation')
    .in('id', ['1f3cefbd-d44c-4b29-bba0-a03dcae7a7e0', '0dfa4c5a-f17d-46fa-b18f-f4ffc0fc8591', '73a5b348-ba7e-464d-8425-04b6f5d1a47f', '67201b82-aaff-40db-97f1-2802825335f7', 'b684d102-e012-467b-89c5-4fc2f917e6dc']);
  for (const r of chk ?? []) console.log('CHECK', r.id.slice(0, 8), r.status, (r.question_text as string).slice(0, 40), '| fun:', !!r.fun_fact, '| expl:', !!r.explanation);
  const { data: hid } = await db.from('questions').select('id, status').in('id', ['1f3cefbd-d44c-4b29-bba0-a03dcae7a7e0', 'f614a08b-baf0-457f-b43b-4a5e97f43633', 'd8ce8c9b-7cfb-4cf0-bf4a-954cb5524c85', '7a4e596e-9e65-4118-bd60-17b3780e1831']);
  console.log('HIDDEN', (hid ?? []).map((r) => r.status).join(','));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- question_feedback is not in the generated types
  const { data: open, error } = await (db as any).from('question_feedback').select('id, question_id, feedback_text, questions(status)').is('resolved_at', null);
  if (error) throw new Error(error.message);
  let n = 0;
  for (const f of (open ?? []) as Array<{ id: string; question_id: string; feedback_text: string }>) {
    const status = (f as unknown as { questions: { status: string } }).questions?.status;
    let note: string | null = null;
    if (KEEP_OPEN_QUESTIONS.has(f.question_id)) note = null;
    else if (LIVE_NOTES[f.question_id]) note = LIVE_NOTES[f.question_id];
    else if (status !== 'published' && CATEGORY_TALK.test(f.feedback_text)) note = null; // category review
    else if (status !== 'published') note = 'question hidden (a repeat, or failed the re-check); the kept version was reviewed';
    if (!note) { console.log('OPEN', f.question_id.slice(0, 8), f.feedback_text.slice(0, 60)); continue; }
    note = `review 2026-12-18: ${note}`;
    n++;
    if (dry) { console.log('WOULD', f.question_id.slice(0, 8), note); continue; }
    const { error: e2 } = await (db as any).from('question_feedback').update({ resolved_at: new Date().toISOString(), resolved_note: note } as never).eq('id', f.id).is('resolved_at', null);
    if (e2) throw new Error(e2.message);
  }
  console.log(dry ? 'WOULD RESOLVE' : 'RESOLVED', n, 'of', (open ?? []).length);
}
main().catch((e) => { console.error(e); process.exit(1); });
