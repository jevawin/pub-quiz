#!/usr/bin/env node
/** Read-only: re-run ONLY the Wikipedia stage for questions in a sample JSONL whose Wikipedia verdict was "no". */
import { readFileSync } from 'node:fs';
import { createSupabaseClient } from '../lib/supabase.js';
import { callClaude } from '../lib/claude-cli.js';
import { checkWikipedia, type CheckQuestion } from '../lib/three-source.js';
import { wikiApi } from '../lib/wiki-api.js';

async function main(): Promise<void> {
  const file = process.argv[2];
  const only = process.argv[3] ? new Set(readFileSync(process.argv[3], 'utf8').split('\n').filter(Boolean)) : null;
  const ids = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => r.wikipedia && !r.wikipedia.ok && (!only || only.has(r.q))).map((r) => r.id as string);
  const db = createSupabaseClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data } = await db.from('questions').select('id, question_text, correct_answer, distractors, fact_entities').in('id', ids);
  const deps = { call: callClaude, model: 'opus', webModel: 'sonnet', wiki: wikiApi('PubQuizPipeline/1.0 (three-source recheck)') };
  let ok = 0;
  for (const q of data ?? []) {
    const v = await checkWikipedia(q as unknown as CheckQuestion, deps).catch((e) => ({ ok: false, score: 0, reason: `ERROR ${e}`, refs: [] }));
    if (v.ok) ok++;
    console.log(`${v.ok ? 'NOW-OK' : 'STILL-NO'}\t${q.question_text}\t${q.correct_answer}\t${v.reason}`);
  }
  console.log(`WIKI-RECHECK\t${ok}/${ids.length} now confirmed`);
}
main().catch((e) => { console.error(e); process.exit(1); });
