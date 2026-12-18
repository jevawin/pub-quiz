#!/usr/bin/env node
/**
 * Read-only sample of the three-source fact-check (dedup step 3): runs ALL three sources (no short-circuit) on a
 * random sample of published questions and prints per-source pass rates + every failure. Writes NOTHING to the DB;
 * full verdicts go to --out (JSONL).
 *   npx tsx src/scripts/three-source-sample.ts --limit 50 --concurrency 4 --out /tmp/ts-sample.jsonl
 */
import { appendFileSync, writeFileSync } from 'node:fs';
import { createSupabaseClient } from '../lib/supabase.js';
import { callClaude } from '../lib/claude-cli.js';
import { threeSourceCheck, type CheckQuestion, type ThreeSourceResult } from '../lib/three-source.js';
import { wikiApi } from '../lib/wiki-api.js';

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const opt = (k: string, d: string): string => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  const limit = Number(opt('--limit', '50'));
  const conc = Math.min(6, Number(opt('--concurrency', '4')));
  const out = opt('--out', '/tmp/three-source-sample.jsonl');
  const model = opt('--model', 'opus');
  const webModel = opt('--web-model', 'sonnet');
  const db = createSupabaseClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  // Random sample: page through ids and pick at random (PostgREST has no ORDER BY random()).
  const ids: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await db.from('questions').select('id').eq('status', 'published').order('id').range(from, from + 999);
    ids.push(...(data ?? []).map((r) => r.id));
    if (!data || data.length < 1000) break;
  }
  const pick = new Set<string>();
  while (pick.size < Math.min(limit, ids.length)) pick.add(ids[Math.floor(Math.random() * ids.length)]);
  const { data: rows, error } = await db.from('questions').select('id, question_text, correct_answer, distractors, fact_entities').in('id', [...pick]);
  if (error) throw new Error(error.message);
  writeFileSync(out, '');
  const deps = { call: callClaude, model, webModel, wiki: wikiApi('PubQuizPipeline/1.0 (three-source sample)') };
  const qs = (rows ?? []) as unknown as CheckQuestion[];
  const results: Array<{ q: CheckQuestion; r?: ThreeSourceResult; err?: string }> = [];
  let next = 0;
  await Promise.all(Array.from({ length: conc }, async () => {
    while (next < qs.length) {
      const q = qs[next++];
      try {
        const r = await threeSourceCheck(q, deps, { allStages: true });
        results.push({ q, r });
        appendFileSync(out, JSON.stringify({ id: q.id, q: q.question_text, a: q.correct_answer, ...r }) + '\n');
      } catch (e) {
        results.push({ q, err: e instanceof Error ? e.message : String(e) });
        appendFileSync(out, JSON.stringify({ id: q.id, q: q.question_text, a: q.correct_answer, error: String(e) }) + '\n');
      }
      console.error(`done ${results.length}/${qs.length}`);
    }
  }));
  const ok = results.filter((x) => x.r);
  const rate = (k: 'own' | 'wikipedia' | 'web') => `${ok.filter((x) => x.r![k]?.ok).length}/${ok.length}`;
  for (const x of results) {
    if (x.err) console.log(`ERROR\t${x.q.question_text}\t${x.err}`);
    else if (!x.r!.pass) {
      const bad = (['own', 'wikipedia', 'web'] as const).filter((k) => !x.r![k]?.ok).map((k) => `${k}: ${x.r![k]?.reason}`).join(' || ');
      console.log(`FAIL\t${x.q.question_text}\t${x.q.correct_answer}\t${bad}`);
    }
  }
  console.log(`SUMMARY\tsample=${results.length}\tpass_all_three=${ok.filter((x) => x.r!.pass).length}\town=${rate('own')}\twikipedia=${rate('wikipedia')}\tweb=${rate('web')}\terrors=${results.length - ok.length}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
