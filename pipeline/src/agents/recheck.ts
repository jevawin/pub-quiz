/**
 * Bank re-check (2026-12-18, Jamie: "clean up the questions we have before we continue adding new ones").
 * Re-checks PUBLISHED questions, most-exposed first (recheck_queue RPC), with two independent sources:
 *   own knowledge (opus) -> a non-Wikipedia web source (sonnet + WebSearch only).
 * Wikipedia is NOT a gate here: on a 50-question sample it said "not in the extract" for 9 correct questions
 * (Yangtze, Shadowfax, Malta...), so gating on it would park ~18% of a good bank.
 * Pass  -> rechecked_at + recheck_result stored, question stays published.
 * Fail  -> status 'parked', parked_reason 'recheck failed [stage]: reason' (undo: revert_recheck_parks RPC).
 * Infra error (CLI/parse) -> left untouched, retried on a later run.
 */
import type { PipelineConfig } from '../lib/config.js';
import { callGoverned, type TokenAccumulator } from '../lib/claude.js';
import { UsageStopError, type UsageGovernor } from '../lib/usage.js';
import { createSupabaseClient } from '../lib/supabase.js';
import { log } from '../lib/logger.js';
import {
  CheckInfraError,
  checkOwn,
  checkWeb,
  type CheckQuestion,
  type SourceVerdict,
  type ThreeSourceDeps,
} from '../lib/three-source.js';

export const RECHECK_VERSION = 'recheck-v1';

export interface RecheckResult {
  version: string;
  pass: boolean;
  failed_at: 'own' | 'web' | null;
  own?: SourceVerdict;
  web?: SourceVerdict;
}

export interface RecheckOutcome {
  passed: number;
  parked: number;
  deferred: number;
  stopReason: string | null;
  /** true when the usage governor stopped the run (stopReason is its reason). */
  usageStop: boolean;
  /** Twins (parked same-target questions) re-checked after their keeper failed: promoted / failed. */
  twinsPromoted: number;
  twinsFailed: number;
  /** Fun facts written for questions that had none (taken from the web stage's source). */
  funFactsAdded: number;
}

type Sb = ReturnType<typeof createSupabaseClient>;

export async function recheckOne(q: CheckQuestion, deps: ThreeSourceDeps, opts: { wantFunFact?: boolean } = {}): Promise<RecheckResult> {
  const r: RecheckResult = { version: RECHECK_VERSION, pass: false, failed_at: null };
  r.own = await checkOwn(q, deps);
  if (!r.own.ok) {
    r.failed_at = 'own';
    return r;
  }
  r.web = await checkWeb(q, deps, opts);
  if (!r.web.ok) {
    r.failed_at = 'web';
    return r;
  }
  r.pass = true;
  return r;
}

export function parkReason(r: RecheckResult): string {
  const why = r.failed_at ? r[r.failed_at]?.reason ?? '' : '';
  return `recheck failed [${r.failed_at}]: ${why}`.slice(0, 300);
}

/** Writes one verdict. Only touches a row that is still published (an admin may have acted meanwhile). */
export async function recordRecheck(sb: Sb, id: string, r: RecheckResult, now = new Date()): Promise<void> {
  const base = { rechecked_at: now.toISOString(), recheck_result: r };
  // A passing question that had no fun fact gets the one the web stage took from its source (asked only then).
  const patch = r.pass
    ? r.web?.fun_fact ? { ...base, fun_fact: r.web.fun_fact } : base
    : { ...base, status: 'parked', parked_reason: parkReason(r) };
  const { error } = (await (sb
    .from('questions')
    .update(patch as never)
    .eq('id', id)
    .eq('status', 'published') as unknown as Promise<{ error: { message: string } | null }>));
  if (error) throw new Error(`recheck write failed for ${id}: ${error.message}`);
}

type Row = { id: string; question_text: string; correct_answer: string; distractors: unknown; fact_entities: string[] | null };
const toCheck = (row: Row): CheckQuestion => ({
  id: row.id,
  question_text: row.question_text,
  correct_answer: row.correct_answer,
  distractors: Array.isArray(row.distractors) ? (row.distractors as string[]) : [],
  fact_entities: row.fact_entities,
});

export const MAX_TWINS = 3;

/**
 * A keeper just failed: re-check its parked twins (same target) best-first and promote the first that passes, so the
 * target stays in the quiz. A twin that fails is marked 'recheck failed' (it stays parked). Infra errors on a twin
 * just stop the attempt (the target is lost for now; nothing is half-written). UsageStopError propagates.
 */
export async function tryTwins(sb: Sb, keeperId: string, deps: ThreeSourceDeps, out: RecheckOutcome): Promise<string | null> {
  const { data, error } = await sb.rpc('recheck_twins' as never, { p_keeper: keeperId, p_limit: MAX_TWINS } as never);
  if (error) {
    log('warn', 'recheck_twins failed', { keeperId, error: (error as { message: string }).message });
    return null;
  }
  for (const row of (data ?? []) as Row[]) {
    let r: RecheckResult;
    try {
      r = await recheckOne(toCheck(row), deps);
    } catch (e) {
      if (e instanceof UsageStopError) throw e;
      log('warn', 'Twin recheck deferred (infrastructure error)', { keeperId, twinId: row.id, error: e instanceof Error ? e.message : String(e) });
      return null;
    }
    if (r.pass) {
      const { data: ok, error: e2 } = await sb.rpc('promote_twin' as never, { p_old_keeper: keeperId, p_twin: row.id, p_result: r } as never);
      if (e2) throw new Error(`promote_twin failed for ${row.id}: ${(e2 as { message: string }).message}`);
      if (ok) {
        out.twinsPromoted++;
        log('info', 'Twin promoted in place of failed keeper', { keeperId, twinId: row.id });
        return row.id;
      }
      continue; // someone changed it meanwhile; try the next
    }
    const { error: e3 } = await sb.rpc('fail_twin' as never, { p_twin: row.id, p_result: r, p_reason: parkReason(r) } as never);
    if (e3) throw new Error(`fail_twin failed for ${row.id}: ${(e3 as { message: string }).message}`);
    out.twinsFailed++;
  }
  return null;
}

export interface RecheckOptions {
  supabase?: Sb;
  /** Max questions this run (env RECHECK_MAX); default unlimited (usage governor / deadline stop it). */
  max?: number;
  concurrency?: number;
  call?: ThreeSourceDeps['call'];
  /** Stop after this many infra errors in a row (CLI broken, not the questions). */
  maxConsecutiveDeferred?: number;
}

export async function runRecheckAgent(
  config: PipelineConfig,
  acc: TokenAccumulator,
  gov: UsageGovernor,
  opts: RecheckOptions = {},
): Promise<RecheckOutcome> {
  const sb = opts.supabase ?? createSupabaseClient(config.supabaseUrl, config.supabaseServiceRoleKey);
  const deps: ThreeSourceDeps = {
    call: opts.call ?? ((o) => callGoverned(o, acc, gov)),
    model: config.claudeModelAudit,
    webModel: config.claudeModelWebCheck ?? 'sonnet',
    wiki: { search: async () => [], text: async () => null }, // unused: Wikipedia is not a recheck stage
  };
  const max = opts.max ?? Infinity;
  const conc = Math.max(1, Math.min(8, opts.concurrency ?? 4));
  const maxDefer = opts.maxConsecutiveDeferred ?? 12;
  const out: RecheckOutcome = { passed: 0, parked: 0, deferred: 0, stopReason: null, usageStop: false, twinsPromoted: 0, twinsFailed: 0, funFactsAdded: 0 };
  const skip = new Set<string>(); // deferred this run: don't retry until next run
  let started = 0;
  let deferStreak = 0;
  let stop: string | null = null;

  while (!stop && started < max) {
    const want = Math.min(200, max - started) + skip.size;
    const { data, error } = await sb.rpc('recheck_queue' as never, { p_limit: Math.min(2000, want) } as never);
    if (error) throw new Error(`recheck_queue failed: ${(error as { message: string }).message}`);
    const rows = ((data ?? []) as Array<{ id: string; question_text: string; correct_answer: string; distractors: unknown; fact_entities: string[] | null }>)
      .filter((r) => !skip.has(r.id))
      .slice(0, max - started);
    if (rows.length === 0) {
      out.stopReason = 'bank fully re-checked';
      break;
    }
    // Which of these have no fun fact (recheck_queue does not return it). Fails open: no ask, no harm.
    const noFun = new Set<string>();
    try {
      const { data: ff } = await (sb.from('questions').select('id, fun_fact').in('id', rows.map((r) => r.id)) as unknown as Promise<{ data: Array<{ id: string; fun_fact: string | null }> | null }>);
      for (const x of ff ?? []) if (!x.fun_fact || !x.fun_fact.trim()) noFun.add(x.id);
    } catch {
      /* fun facts are optional */
    }
    let next = 0;
    await Promise.all(
      Array.from({ length: conc }, async () => {
        while (!stop && next < rows.length) {
          const row = rows[next++];
          started++;
          const q: CheckQuestion = {
            id: row.id,
            question_text: row.question_text,
            correct_answer: row.correct_answer,
            distractors: Array.isArray(row.distractors) ? (row.distractors as string[]) : [],
            fact_entities: row.fact_entities,
          };
          try {
            const r = await recheckOne(q, deps, { wantFunFact: noFun.has(q.id) });
            await recordRecheck(sb, q.id, r);
            if (r.pass && r.web?.fun_fact) out.funFactsAdded++;
            deferStreak = 0;
            if (r.pass) out.passed++;
            else {
              out.parked++;
              log('info', 'Recheck parked question', { questionId: q.id, failedAt: r.failed_at, reason: parkReason(r) });
              try {
                await tryTwins(sb, q.id, deps, out);
              } catch (e) {
                if (e instanceof UsageStopError) throw e;
                log('warn', 'Twin fallback failed', { keeperId: q.id, error: e instanceof Error ? e.message : String(e) });
              }
            }
          } catch (e) {
            if (e instanceof UsageStopError) {
              stop = e.reason;
              out.usageStop = true;
              return;
            }
            skip.add(q.id);
            out.deferred++;
            deferStreak++;
            log('warn', 'Recheck deferred (infrastructure error)', {
              questionId: q.id,
              error: e instanceof CheckInfraError || e instanceof Error ? e.message : String(e),
            });
            if (deferStreak >= maxDefer) stop = `${deferStreak} infrastructure errors in a row`;
          }
        }
      }),
    );
    log('info', 'Recheck progress', { ...out });
  }
  if (stop) out.stopReason = stop;
  else if (!out.stopReason && started >= max) out.stopReason = 'max questions';
  return out;
}
