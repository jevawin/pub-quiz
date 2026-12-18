import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PipelineConfig } from '../../src/lib/config.js';
import { UsageStopError } from '../../src/lib/usage.js';

vi.mock('../../src/lib/logger.js', () => ({ log: vi.fn() }));

import { runRecheckAgent, recheckOne, parkReason } from '../../src/agents/recheck.js';

const cfg = { supabaseUrl: 'u', supabaseServiceRoleKey: 'k', claudeModelAudit: 'opus' } as unknown as PipelineConfig;
const acc = {} as never;
const gov = {} as never;

const asRow = (id: string) => ({ id, question_text: `Q ${id}`, correct_answer: `A ${id}`, distractors: ['x', 'y', 'z'], fact_entities: null });
function fakeSb(rows: Array<{ id: string }>, twins: Record<string, string[]> = {}, noFun: string[] = []) {
  const updates: Array<{ id: string; data: any; statusGuard: string | undefined }> = [];
  const done = new Set<string>();
  const promoted: Array<[string, string]> = [];
  const failedTwins: string[] = [];
  const sb: any = {
    promoted,
    failedTwins,
    rpc: vi.fn(async (n: string, a: any) => {
      if (n === 'recheck_twins') return { data: (twins[a.p_keeper] ?? []).slice(0, a.p_limit).map(asRow), error: null };
      if (n === 'promote_twin') { promoted.push([a.p_old_keeper, a.p_twin]); return { data: true, error: null }; }
      if (n === 'fail_twin') { failedTwins.push(a.p_twin); expect(a.p_reason).toMatch(/^recheck failed /); return { data: true, error: null }; }
      return { data: rows.filter((r) => !done.has(r.id)).slice(0, a.p_limit).map((r) => asRow(r.id)), error: null };
    }),
    from: () => ({
      select: () => ({
        in: (_k: string, ids: string[]) => Promise.resolve({ data: ids.map((id) => ({ id, fun_fact: noFun.includes(id) ? null : 'has one' })), error: null }),
      }),
      update: (data: any) => ({
        eq: (_k: string, id: string) => ({
          eq: (_k2: string, v: string) => {
            updates.push({ id, data, statusGuard: v });
            done.add(id);
            return Promise.resolve({ error: null });
          },
        }),
      }),
    }),
  };
  return { sb, updates };
}

const verdict = (ok: boolean, reason = ok ? 'fine' : 'wrong') => JSON.stringify({ is_correct: ok, score: ok ? 3 : 0, reason, source_url: ok ? 'https://britannica.com/x' : null });

/** call(): own stage = model opus without webSearch; web stage = webSearch true. plan[id] = [ownOk, webOk] or Error. */
function caller(plan: Record<string, [boolean, boolean] | Error | 'usage'>) {
  return vi.fn(async (o: { prompt: string; webSearch?: boolean }) => {
    const id = /Q (\w+)/.exec(o.prompt)![1];
    const p = plan[id];
    if (p === 'usage') throw new UsageStopError('budget');
    if (p instanceof Error) throw p;
    return { text: verdict(o.webSearch ? p[1] : p[0]) } as never;
  });
}

describe('recheck agent', () => {
  beforeEach(() => vi.clearAllMocks());

  it('pass keeps the question published; a fail parks it with the failing stage', async () => {
    const { sb, updates } = fakeSb([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    const call = caller({ a: [true, true], b: [false, true], c: [true, false] });
    const r = await runRecheckAgent(cfg, acc, gov, { supabase: sb, call, concurrency: 1 });
    expect(r).toMatchObject({ passed: 1, parked: 2, deferred: 0, stopReason: 'bank fully re-checked', usageStop: false });
    const by = Object.fromEntries(updates.map((u) => [u.id, u]));
    expect(by.a.data.status).toBeUndefined();
    expect(by.a.data.recheck_result.pass).toBe(true);
    expect(by.b.data).toMatchObject({ status: 'parked' });
    expect(by.b.data.parked_reason).toMatch(/^recheck failed \[own\]: /);
    expect(by.c.data.parked_reason).toMatch(/^recheck failed \[web\]: /);
    // every write is guarded on status = published
    expect(updates.every((u) => u.statusGuard === 'published')).toBe(true);
  });

  it('own fail never spends a web call', async () => {
    const call = caller({ a: [false, true] });
    const r = await recheckOne({ id: 'a', question_text: 'Q a', correct_answer: 'A', distractors: [] }, { call, model: 'opus', webModel: 'sonnet', wiki: {} as never });
    expect(r.failed_at).toBe('own');
    expect(call).toHaveBeenCalledTimes(1);
    expect(parkReason(r)).toBe('recheck failed [own]: wrong');
  });

  it('infra errors leave the question untouched and skip it for the rest of the run', async () => {
    const { sb, updates } = fakeSb([{ id: 'a' }, { id: 'b' }]);
    const call = caller({ a: new Error('cli exploded'), b: [true, true] });
    const r = await runRecheckAgent(cfg, acc, gov, { supabase: sb, call, concurrency: 1 });
    expect(r).toMatchObject({ passed: 1, parked: 0, deferred: 1, stopReason: 'bank fully re-checked' });
    expect(updates.map((u) => u.id)).toEqual(['b']);
  });

  it('stops after a streak of infra errors', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ id: `q${i}` }));
    const { sb } = fakeSb(rows);
    const plan = Object.fromEntries(rows.map((r) => [r.id, new Error('down')]));
    const r = await runRecheckAgent(cfg, acc, gov, { supabase: sb, call: caller(plan), concurrency: 1, maxConsecutiveDeferred: 5 });
    expect(r.deferred).toBe(5);
    expect(r.stopReason).toBe('5 infrastructure errors in a row');
  });

  it('a usage stop ends the run without writing the interrupted question', async () => {
    const { sb, updates } = fakeSb([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    const r = await runRecheckAgent(cfg, acc, gov, { supabase: sb, call: caller({ a: [true, true], b: 'usage', c: [true, true] }), concurrency: 1 });
    expect(r).toMatchObject({ passed: 1, usageStop: true, stopReason: 'budget' });
    expect(updates.map((u) => u.id)).toEqual(['a']);
  });

  it('honours max', async () => {
    const { sb, updates } = fakeSb([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    const r = await runRecheckAgent(cfg, acc, gov, { supabase: sb, call: caller({ a: [true, true], b: [true, true], c: [true, true] }), max: 2, concurrency: 2 });
    expect(r.passed).toBe(2);
    expect(r.stopReason).toBe('max questions');
    expect(updates).toHaveLength(2);
  });
  it('a failed keeper: twins re-checked best-first, first pass promoted, earlier failures marked', async () => {
    const { sb } = fakeSb([{ id: 'k' }], { k: ['t1', 't2', 't3'] });
    const r = await runRecheckAgent(cfg, acc, gov, { supabase: sb, call: caller({ k: [false, true], t1: [true, false], t2: [true, true], t3: [true, true] }), concurrency: 1 });
    expect(r).toMatchObject({ parked: 1, twinsPromoted: 1, twinsFailed: 1 });
    expect(sb.failedTwins).toEqual(['t1']);
    expect(sb.promoted).toEqual([['k', 't2']]);
  });

  it('a passing question never looks for twins; all twins failing loses the target', async () => {
    const { sb } = fakeSb([{ id: 'a' }, { id: 'k' }], { a: ['x'], k: ['t1', 't2'] });
    const r = await runRecheckAgent(cfg, acc, gov, { supabase: sb, call: caller({ a: [true, true], k: [true, false], t1: [false, true], t2: [true, false] }), concurrency: 1 });
    expect(r).toMatchObject({ passed: 1, parked: 1, twinsPromoted: 0, twinsFailed: 2 });
    expect(sb.rpc.mock.calls.filter((c: any[]) => c[0] === 'recheck_twins').map((c: any[]) => c[1].p_keeper)).toEqual(['k']);
  });

  it('an infra error on a twin stops the fallback without writing it', async () => {
    const { sb } = fakeSb([{ id: 'k' }], { k: ['t1', 't2'] });
    const r = await runRecheckAgent(cfg, acc, gov, { supabase: sb, call: caller({ k: [false, true], t1: new Error('down'), t2: [true, true] }), concurrency: 1 });
    expect(r).toMatchObject({ parked: 1, twinsPromoted: 0, twinsFailed: 0, deferred: 0 });
    expect(sb.promoted).toEqual([]);
  });
  it('asks the web stage for a fun fact ONLY when the question has none, and stores it on a pass', async () => {
    const { sb, updates } = fakeSb([{ id: 'a' }, { id: 'b' }], {}, ['a']);
    const systems: Record<string, string> = {};
    const call = vi.fn(async (o: { prompt: string; system: string; webSearch?: boolean }) => {
      const id = /Q (\w+)/.exec(o.prompt)![1];
      if (o.webSearch) systems[id] = o.system;
      const ff = o.webSearch ? 'The answer was nearly called something else entirely, according to the museum that holds the original.' : undefined;
      return { text: JSON.stringify({ is_correct: true, score: 3, reason: 'ok', source_url: o.webSearch ? 'https://britannica.com/x' : null, fun_fact: ff }) } as never;
    });
    const r = await runRecheckAgent(cfg, acc, gov, { supabase: sb, call, concurrency: 1 });
    expect(r.funFactsAdded).toBe(1);
    expect(systems.a).toMatch(/has NO fun fact yet/);
    expect(systems.b).not.toMatch(/has NO fun fact yet/);
    const by = Object.fromEntries(updates.map((u) => [u.id, u.data]));
    expect(by.a.fun_fact).toMatch(/museum/);
    expect(by.b.fun_fact).toBeUndefined();
  });

  it('a too-short or link-laden fun fact is dropped', async () => {
    const { cleanFunFact } = await import('../../src/lib/three-source.js');
    expect(cleanFunFact('Short.')).toBeNull();
    expect(cleanFunFact('See https://example.com for a surprisingly long and detailed story about this.')).toBeNull();
    expect(cleanFunFact('  The croissant only became a French icon in the 19th century, long after the Viennese kipferl.  ')).toMatch(/^The croissant/);
  });
});
