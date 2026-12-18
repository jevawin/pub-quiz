import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PipelineConfig } from '../../src/lib/config.js';
import { UsageStopError } from '../../src/lib/usage.js';

vi.mock('../../src/lib/logger.js', () => ({ log: vi.fn() }));

import { runRecheckAgent, recheckOne, parkReason } from '../../src/agents/recheck.js';

const cfg = { supabaseUrl: 'u', supabaseServiceRoleKey: 'k', claudeModelAudit: 'opus' } as unknown as PipelineConfig;
const acc = {} as never;
const gov = {} as never;

function fakeSb(rows: Array<{ id: string }>) {
  const updates: Array<{ id: string; data: any; statusGuard: string | undefined }> = [];
  const done = new Set<string>();
  const sb: any = {
    rpc: vi.fn(async (_n: string, a: { p_limit: number }) => ({
      data: rows.filter((r) => !done.has(r.id)).slice(0, a.p_limit).map((r) => ({
        ...r, question_text: `Q ${r.id}`, correct_answer: `A ${r.id}`, distractors: ['x', 'y', 'z'], fact_entities: null,
      })),
      error: null,
    })),
    from: () => ({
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
});
