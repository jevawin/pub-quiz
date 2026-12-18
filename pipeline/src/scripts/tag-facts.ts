#!/usr/bin/env node
/**
 * Dedup plan step 1 backfill (2026-12-17): tag every live question (published/pending/parked) with the fact it
 * tests — questions.fact_key / fact_entities / fact_tagged_at / fact_tag_model (migration 00046).
 *
 * Batches are sorted by correct answer so the 550 "Isaac Newton" questions are labelled side by side, and keys
 * already written for an answer are fed back into later batches ("Keys already used") for consistency.
 * Calls go through the tool-isolated claude-cli (question text is untrusted). Idempotent and resumable: only
 * untagged rows are fetched, and a row the model fumbles just stays untagged for the next run.
 *
 * Usage guard (manual tool, no nightly governor): stops when the 5-hour window reaches --five-hour (default 50%),
 * any weekly window reaches --weekly (default 90%), on overage / rate-limit status, or if usage is unreadable.
 *
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (the runner script exports them from secrets.env).
 * CLI:
 *   npx tsx src/scripts/tag-facts.ts --dry-run --limit 120        # tag a sample, print, write nothing
 *   npx tsx src/scripts/tag-facts.ts --dry-run --answers 'penicillin,alexander fleming'   # sample by answer
 *   npx tsx src/scripts/tag-facts.ts --limit 600 --max-calls 10
 *   npx tsx src/scripts/tag-facts.ts                              # everything untagged
 */
import { createSupabaseClient, type TypedSupabaseClient } from '../lib/supabase.js';
import { callClaude, type ClaudeCallResult } from '../lib/claude-cli.js';
import { newToken } from '../lib/data-block.js';
import {
  TAG_SYSTEM_PROMPT,
  buildTagPrompt,
  makeBatches,
  normaliseName,
  parseTagResponse,
  type FactTag,
  type TagInput,
} from '../lib/fact-tags.js';
import type { RateLimitInfo } from '../lib/usage.js';
import { log } from '../lib/logger.js';

const LIVE_STATUSES = ['published', 'pending', 'parked'];
const PAGE = 1000;
const KNOWN_KEYS_CAP = 40;

export interface Args {
  dryRun: boolean;
  limit: number | null;
  maxCalls: number;
  batch: number;
  model: string;
  concurrency: number;
  fiveHour: number;
  weekly: number;
  answers: Set<string> | null;
}

export function parseArgs(argv: string[]): Args {
  const a: Args = {
    dryRun: false, limit: null, maxCalls: 1000, batch: 80, model: 'sonnet',
    concurrency: 2, fiveHour: 50, weekly: 90, answers: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = (): string => {
      const x = argv[++i];
      if (x === undefined) throw new Error(`${k} needs a value`);
      return x;
    };
    const n = (): number => {
      const x = Number(v());
      if (!Number.isFinite(x) || x <= 0) throw new Error(`${k} must be a positive number`);
      return x;
    };
    if (k === '--dry-run') a.dryRun = true;
    else if (k === '--limit') a.limit = n();
    else if (k === '--max-calls') a.maxCalls = n();
    else if (k === '--batch') a.batch = Math.min(150, n());
    else if (k === '--concurrency') a.concurrency = Math.min(4, n());
    else if (k === '--five-hour') a.fiveHour = n();
    else if (k === '--weekly') a.weekly = n();
    else if (k === '--answers') a.answers = new Set(v().split(',').map(normaliseName).filter(Boolean));
    else if (k === '--model') {
      a.model = v();
      if (!/^(haiku|sonnet|opus)$/.test(a.model)) throw new Error('--model must be haiku|sonnet|opus');
    } else throw new Error(`unknown argument ${k}`);
  }
  return a;
}

/** null = fine to continue; otherwise the reason to stop. Fails closed on unreadable usage. */
export function usageStop(rl: RateLimitInfo | null, fiveHourPct: number, weeklyPct: number): string | null {
  if (!rl || Object.keys(rl.weekly).length === 0) return 'usage unreadable';
  if (!['allowed', 'allowed_warning'].includes(rl.status)) return `rate limited (${rl.status})`;
  if (rl.isUsingOverage || rl.overageStatus === 'allowed') return 'overage';
  if (Object.values(rl.weekly).some((w) => w.utilization * 100 >= weeklyPct)) return 'weekly ceiling';
  if ((rl.fiveHour?.utilization ?? 0) * 100 >= fiveHourPct) return 'five-hour ceiling';
  return null;
}

async function fetchRows(db: TypedSupabaseClient): Promise<{ todo: TagInput[]; tagged: { a: string; k: string }[] }> {
  const todo: TagInput[] = [];
  const tagged: { a: string; k: string }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('questions')
      .select('id, question_text, correct_answer, fact_key')
      .in('status', LIVE_STATUSES)
      .order('id')
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`fetch questions: ${error.message}`);
    for (const r of data ?? []) {
      if (r.fact_key) tagged.push({ a: normaliseName(r.correct_answer), k: r.fact_key });
      else todo.push({ id: r.id, question_text: r.question_text, correct_answer: r.correct_answer });
    }
    if (!data || data.length < PAGE) break;
  }
  return { todo, tagged };
}

async function writeTags(db: TypedSupabaseClient, tags: FactTag[], model: string): Promise<number> {
  const at = new Date().toISOString();
  let ok = 0;
  for (let i = 0; i < tags.length; i += 10) {
    const res = await Promise.all(
      tags.slice(i, i + 10).map((t) =>
        db
          .from('questions')
          .update({ fact_key: t.fact_key, fact_entities: t.fact_entities, fact_tagged_at: at, fact_tag_model: model })
          .eq('id', t.id)
          .is('fact_tagged_at', null),
      ),
    );
    for (const r of res) {
      if (r.error) log('warn', 'tag write failed', { error: r.error.message });
      else ok++;
    }
  }
  return ok;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  const db = createSupabaseClient(url, key);

  const { todo, tagged } = await fetchRows(db);
  const known = new Map<string, Set<string>>();
  const remember = (answer: string, k: string): void => {
    const s = known.get(answer) ?? new Set<string>();
    s.add(k);
    known.set(answer, s);
  };
  for (const t of tagged) remember(t.a, t.k);

  const pool = args.answers ? todo.filter((r) => args.answers!.has(normaliseName(r.correct_answer))) : todo;
  const rows = args.limit ? makeBatches(pool, pool.length || 1).flat().slice(0, args.limit) : pool;
  const batches = makeBatches(rows, args.batch);
  log('info', 'tag-facts start', {
    untagged: todo.length, alreadyTagged: tagged.length, thisRun: rows.length, batches: batches.length, ...args,
  });

  let calls = 0;
  let written = 0;
  let missing = 0;
  let stop: string | null = null;
  let next = 0;
  const started = Date.now();

  const worker = async (): Promise<void> => {
    while (!stop && next < batches.length) {
      if (calls >= args.maxCalls) { stop = `max calls (${args.maxCalls})`; return; }
      const batch = batches[next++];
      calls++;
      const answers = new Set(batch.map((r) => normaliseName(r.correct_answer)));
      const keys = [...answers].flatMap((a) => [...(known.get(a) ?? [])]).slice(0, KNOWN_KEYS_CAP);
      let result: ClaudeCallResult;
      try {
        result = await callClaude({
          model: args.model,
          system: TAG_SYSTEM_PROMPT,
          prompt: buildTagPrompt(batch, newToken(), keys),
          timeoutMs: 900_000,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        log('warn', 'tag call failed (batch left untagged)', { error: msg.slice(0, 200) });
        missing += batch.length;
        const rl = (e as { rateLimit?: RateLimitInfo | null }).rateLimit ?? null;
        if (rl) stop = usageStop(rl, args.fiveHour, args.weekly) ?? stop;
        continue;
      }
      const parsed = parseTagResponse(result.text, batch);
      missing += parsed.missing.length;
      for (const t of parsed.tags) {
        const row = batch.find((r) => r.id === t.id);
        if (row) remember(normaliseName(row.correct_answer), t.fact_key);
      }
      if (args.dryRun) {
        for (const t of parsed.tags) {
          const row = batch.find((r) => r.id === t.id)!;
          console.log(`${row.correct_answer}\t${t.fact_key}\t[${t.fact_entities.join('; ')}]\t${row.question_text}`);
        }
      } else {
        const n = await writeTags(db, parsed.tags, args.model); // await first: `written += await` loses updates across workers
        written += n;
      }
      const fh = result.rateLimit?.fiveHour?.utilization;
      const wk = result.rateLimit?.weekly.seven_day?.utilization;
      log('info', 'batch done', {
        call: calls, of: batches.length, tagged: parsed.tags.length, missed: parsed.missing.length,
        written, fiveHour: fh === undefined ? null : Math.round(fh * 1000) / 10,
        weekly: wk === undefined ? null : Math.round(wk * 1000) / 10,
        secs: Math.round((Date.now() - started) / 1000),
      });
      stop = stop ?? usageStop(result.rateLimit, args.fiveHour, args.weekly);
    }
  };
  await Promise.all(Array.from({ length: args.concurrency }, worker));
  log('info', 'tag-facts end', {
    stop: stop ?? 'done', calls, written, missed: missing, dryRun: args.dryRun,
    secs: Math.round((Date.now() - started) / 1000),
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    log('error', 'tag-facts failed', { error: e instanceof Error ? e.message : String(e) });
    process.exit(1);
  });
}
