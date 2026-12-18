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
}

type Sb = ReturnType<typeof createSupabaseClient>;

export async function recheckOne(q: CheckQuestion, deps: ThreeSourceDeps): Promise<RecheckResult> {
  const r: RecheckResult = { version: RECHECK_VERSION, pass: false, failed_at: null };
  r.own = await checkOwn(q, deps);
  if (!r.own.ok) {
    r.failed_at = 'own';
    return r;
  }
  r.web = await checkWeb(q, deps);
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
  const patch = r.pass ? base : { ...base, status: 'parked', parked_reason: parkReason(r) };
  const { error } = (await (sb
    .from('questions')
    .update(patch as never)
    .eq('id', id)
    .eq('status', 'published') as unknown as Promise<{ error: { message: string } | null }>));
  if (error) throw new Error(`recheck write failed for ${id}: ${error.message}`);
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
  const out: RecheckOutcome = { passed: 0, parked: 0, deferred: 0, stopReason: null, usageStop: false };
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
            const r = await recheckOne(q, deps);
            await recordRecheck(sb, q.id, r);
            deferStreak = 0;
            if (r.pass) out.passed++;
            else {
              out.parked++;
              log('info', 'Recheck parked question', { questionId: q.id, failedAt: r.failed_at, reason: parkReason(r) });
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
