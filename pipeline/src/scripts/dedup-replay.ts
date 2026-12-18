#!/usr/bin/env node
/**
 * Read-only replay of the one-fact gate (dedup step 2) against real questions: takes the newest N published
 * questions, re-runs them through dedupBatch in batches of 5 (as the generator does), with each question's own
 * row excluded from its candidates, and prints what the gate would have done. Writes NOTHING to the DB.
 *   npx tsx src/scripts/dedup-replay.ts --limit 50 [--model sonnet] [--offset 0]
 */
import { createSupabaseClient } from '../lib/supabase.js';
import { callClaude } from '../lib/claude-cli.js';
import { dedupBatch } from '../lib/fact-dedup.js';
import { fetchFactCandidates } from '../agents/questions.js';

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const opt = (k: string, d: string): string => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  const limit = Number(opt('--limit', '50'));
  const offset = Number(opt('--offset', '0'));
  const model = opt('--model', 'sonnet');
  const db = createSupabaseClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data, error } = await db
    .from('questions')
    .select('id, question_text, correct_answer, fact_key')
    .eq('status', 'published')
    .order('published_at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  let acc = 0, dup = 0, fail = 0;
  for (let i = 0; i < rows.length; i += 5) {
    const batch = rows.slice(i, i + 5);
    const ids = batch.map((r) => r.id);
    const r = await dedupBatch(batch, { call: callClaude, model, candidates: (t) => fetchFactCandidates(db, t, ids) });
    for (const a of r.accepted) { acc++; console.log(`NEW\t${a.item.question_text}\t${a.item.correct_answer}\t[${a.tag.fact_key}]`); }
    for (const d of r.duplicates) { dup++; console.log(`DUP-${d.how}\t${d.item.question_text}\t${d.item.correct_answer}\t[${d.tag.fact_key}]\t= [${d.of.fact_key}] e.g. ${d.of.example_text}`); }
    for (const f of r.failed) { fail++; console.log(`FAIL\t${f.item.question_text}\t${f.reason}`); }
  }
  console.log(`SUMMARY\tquestions=${rows.length}\tnew=${acc}\tduplicate=${dup}\tfailed=${fail}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
