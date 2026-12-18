#!/usr/bin/env node
/**
 * Read-only A/B of the question writer (dedup step 2): for each category slug, builds the generation prompt exactly
 * as the Questions agent does (recent-20 texts + optional "covered facts" block), generates 5 questions, runs them
 * through the one-fact gate, and prints the yield. Writes NOTHING to the DB.
 *   npx tsx src/scripts/gen-preview.ts --slugs world-cup,rivers [--no-covered] [--runs 1]
 */
import { createSupabaseClient } from '../lib/supabase.js';
import { callClaude } from '../lib/claude-cli.js';
import { extractJson } from '../lib/claude.js';
import { QuestionBatchSchema } from '../lib/schemas.js';
import { dedupBatch } from '../lib/fact-dedup.js';
import { listUsableSlugs } from '../lib/categories.js';
import { GENERAL_KNOWLEDGE_SLUG } from '../lib/general-knowledge-guard.js';
import { SYSTEM_PROMPT, buildGenerationPrompt, coveredFactsSection, fetchFactCandidates } from '../agents/questions.js';

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const opt = (k: string, d: string): string => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  const slugs = opt('--slugs', '').split(',').filter(Boolean);
  const covered = !argv.includes('--no-covered');
  const runs = Number(opt('--runs', '1'));
  const db = createSupabaseClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const slugList = (await listUsableSlugs(db)).filter((s) => /^[a-z0-9-]+$/.test(s) && s !== GENERAL_KNOWLEDGE_SLUG).join('\n');
  let total = 0, fresh = 0;
  for (const slug of slugs) {
    const { data: cat } = await db.from('categories').select('id, name, slug').eq('slug', slug).single();
    if (!cat) { console.log(`SKIP\t${slug}\tno such category`); continue; }
    const { data: recent } = (await db.from('question_categories').select('questions!inner(question_text, created_at)')
      .eq('category_id', cat.id).order('created_at', { ascending: false, foreignTable: 'questions' }).limit(20)) as unknown as { data: Array<{ questions: { question_text: string } }> | null };
    const texts = (recent ?? []).map((r) => r.questions.question_text);
    let dedupSection = texts.length ? `\n\nExisting questions to avoid (do NOT create similar questions):\n${texts.map((q, i) => `${i + 1}. ${q}`).join('\n')}` : '';
    if (covered) dedupSection += await coveredFactsSection(db, cat.id);
    for (let r = 0; r < runs; r++) {
      const prompt = buildGenerationPrompt({ categoryName: cat.name, categorySlug: cat.slug, dedupSection, dedupNote: '', slugList, count: 5 }, []);
      const out = await callClaude({ model: 'sonnet', system: SYSTEM_PROMPT, prompt });
      const qs = QuestionBatchSchema.parse(JSON.parse(extractJson(out.text))).questions;
      const g = await dedupBatch(qs, { call: callClaude, model: 'sonnet', candidates: (t) => fetchFactCandidates(db, t) });
      total += qs.length; fresh += g.accepted.length;
      for (const a of g.accepted) console.log(`NEW\t${slug}\t${a.item.question_text}\t${a.item.correct_answer}`);
      for (const d of g.duplicates) console.log(`DUP\t${slug}\t${d.item.question_text}\t= ${d.of.fact_key}`);
      for (const f of g.failed) console.log(`FAIL\t${slug}\t${f.item.question_text}\t${f.reason}`);
    }
  }
  console.log(`SUMMARY\tcovered=${covered}\tgenerated=${total}\tnew=${fresh}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
