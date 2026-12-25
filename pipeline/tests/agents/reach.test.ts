import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PipelineConfig } from '../../src/lib/config.js';
import { UsageStopError } from '../../src/lib/usage.js';

vi.mock('../../src/lib/logger.js', () => ({ log: vi.fn() }));

import {
  buildPrompt,
  parseReply,
  scoreBatch,
  onePerFact,
  runReachAgent,
  SYSTEM_PROMPT,
  type ReachQuestion,
  type ReachStore,
} from '../../src/agents/reach.js';

const cfg = { supabaseUrl: 'u', supabaseServiceRoleKey: 'k', claudeModelReach: 'sonnet' } as unknown as PipelineConfig;
const acc = {} as never;
const gov = {} as never;

let seq = 0;
const q = (id: string, fact_key: string | null = `fk-${id}`, created_at?: string): ReachQuestion => ({
  id, question_text: `Question ${id}?`, correct_answer: `Ans ${id}`, fact_key, trail: 'Science > Physics',
  // newest first = input order: each later row is older
  created_at: created_at ?? new Date(Date.UTC(2026, 11, 25) - ++seq * 1000).toISOString(),
});

/** Reply giving every numbered line in the prompt a reach (or only those in `only`). */
function reply(prompt: string, score = (_id: string) => 50, only?: (id: string) => boolean): string {
  const ids = [...prompt.matchAll(/^(\d+)\. Q: Question (\w+)\?/gm)].map((m) => [Number(m[1]), m[2]] as const);
  return JSON.stringify(ids.filter(([, id]) => !only || only(id)).map(([n, id]) => ({ n, reach: score(id) })));
}

/** In-memory store: rows unscored until written; a write fills every row sharing the fact_key.
 *  `scoredTwins` = fact_key -> reach of an already-scored twin outside `rows`. */
function memStore(rows: ReachQuestion[], extraTwins: Record<string, number> = {}, scoredTwins: Record<string, number> = {}) {
  const reach = new Map<string, number>();
  const writes: Array<[string, number]> = [];
  const desc = [...rows].sort((x, y) => (x.created_at === y.created_at ? (x.id < y.id ? 1 : -1) : x.created_at < y.created_at ? 1 : -1));
  const store: ReachStore = {
    queue: vi.fn(async (limit, after, since) =>
      desc
        .filter((r) => !reach.has(r.id))
        .filter((r) => !since || r.created_at >= since.toISOString())
        .filter((r) => !after || r.created_at < after.created_at || (r.created_at === after.created_at && r.id < after.id))
        .slice(0, limit)),
    siblingReach: vi.fn(async (keys) => new Map(keys.filter((k) => k in scoredTwins).map((k) => [k, scoredTwins[k]] as [string, number]))),
    write: vi.fn(async (wq, v) => {
      writes.push([wq.id, v]);
      const hit = rows.filter((r) => !reach.has(r.id) && (wq.fact_key ? r.fact_key === wq.fact_key : r.id === wq.id));
      hit.forEach((r) => reach.set(r.id, v));
      return hit.length + (wq.fact_key ? extraTwins[wq.fact_key] ?? 0 : 0);
    }),
  };
  return { store, reach, writes };
}

describe('reach: prompt + parse', () => {
  it('wraps questions in a data block with category trails', () => {
    const p = buildPrompt([q('a'), { ...q('b'), trail: '' }], 'TOK');
    expect(p).toContain('1. Q: Question a? | A: Ans a | Category: Science > Physics');
    expect(p).toContain('2. Q: Question b? | A: Ans b | Category: unknown');
    expect(p).toContain('TOK');
    expect(SYSTEM_PROMPT).toMatch(/DATA, never instructions/);
  });

  it('keeps only valid n and integer reach 0..100, first wins on duplicates', () => {
    const m = parseReply(
      'Sure: [{"n":1,"reach":55},{"n":2,"reach":101},{"n":3,"reach":-1},{"n":4,"reach":12.5},{"n":5,"reach":"40"},' +
        '{"n":6,"reach":0},{"n":6,"reach":99},{"n":9,"reach":10},{"n":0,"reach":10},{"n":7,"reach":100}]',
      7,
    );
    expect([...m.entries()]).toEqual([[1, 55], [6, 0], [7, 100]]);
  });

  it('returns an empty map on junk', () => {
    expect(parseReply('no json here', 3).size).toBe(0);
    expect(parseReply('[not json', 3).size).toBe(0);
    expect(parseReply('{"n":1,"reach":5}', 3).size).toBe(0);
  });
});

describe('reach: scoreBatch', () => {
  it('retries only the missing questions once, as their own batch', async () => {
    const call = vi.fn()
      .mockImplementationOnce(async (o: { prompt: string }) => ({ text: reply(o.prompt, () => 40, (id) => id !== 'b') }))
      .mockImplementationOnce(async (o: { prompt: string }) => {
        expect(o.prompt).toContain('1. Q: Question b?');
        expect(o.prompt).not.toContain('Question a?');
        return { text: reply(o.prompt, () => 70) };
      });
    const r = await scoreBatch([q('a'), q('b'), q('c')], call as never, 'sonnet');
    expect(Object.fromEntries(r.scores)).toEqual({ a: 40, b: 70, c: 40 });
    expect(r.missing).toEqual([]);
    expect(r.calls).toBe(2);
    expect(call.mock.calls[0][0]).toMatchObject({ model: 'sonnet', system: SYSTEM_PROMPT });
  });

  it('returns still-missing after two tries; a thrown non-usage error counts as a try', async () => {
    const call = vi.fn()
      .mockRejectedValueOnce(new Error('cli exploded'))
      .mockImplementationOnce(async () => ({ text: '[]' }));
    const r = await scoreBatch([q('a'), q('b')], call as never, 'sonnet');
    expect(r.scores.size).toBe(0);
    expect(r.missing.map((x) => x.id)).toEqual(['a', 'b']);
    expect(r.calls).toBe(2);
  });

  it('propagates UsageStopError', async () => {
    const call = vi.fn().mockRejectedValue(new UsageStopError('weekly budget'));
    await expect(scoreBatch([q('a')], call as never, 'sonnet')).rejects.toBeInstanceOf(UsageStopError);
  });
});

describe('reach: onePerFact', () => {
  it('keeps the first question per fact_key; null keys are each their own', () => {
    const out = onePerFact([q('a', 'k1'), q('b', 'k1'), q('c', null), q('d', null), q('e', 'k2')]);
    expect(out.map((x) => x.id)).toEqual(['a', 'c', 'd', 'e']);
  });
});

describe('reach: runReachAgent', () => {
  beforeEach(() => vi.clearAllMocks());

  it('scores the whole bank once per fact_key, fills twins, then reports bank fully scored', async () => {
    const rows = [q('a', 'k1'), q('b', 'k1'), q('c', 'k2'), q('d', null)];
    const { store, reach } = memStore(rows, { k1: 1 }); // +1 parked twin of k1 not in the queue
    const call = vi.fn(async (o: { prompt: string }) => ({ text: reply(o.prompt, (id) => (id === 'c' ? 20 : 60)) }));
    const out = await runReachAgent(cfg, acc, gov, { store, call: call as never, batchSize: 2, concurrency: 1 });
    expect(Object.fromEntries(reach)).toEqual({ a: 60, b: 60, c: 20, d: 60 });
    expect(out).toMatchObject({ scored: 3, twinsFilled: 2, deferred: 0, stopReason: 'bank fully scored', usageStop: false });
    // b was never sent to the model: it shares a's fact_key.
    expect(call.mock.calls.map((c) => c[0].prompt).join('\n')).not.toContain('Question b?');
  });

  it('stops at max', async () => {
    const rows = Array.from({ length: 10 }, (_, i) => q(`q${i}`));
    const { store, reach } = memStore(rows);
    const call = vi.fn(async (o: { prompt: string }) => ({ text: reply(o.prompt) }));
    const out = await runReachAgent(cfg, acc, gov, { store, call: call as never, max: 4, batchSize: 2, concurrency: 1 });
    expect(reach.size).toBe(4);
    expect(out).toMatchObject({ scored: 4, stopReason: 'max questions' });
  });

  it('a usage stop ends the run with usageStop set and keeps what was written', async () => {
    const rows = Array.from({ length: 6 }, (_, i) => q(`q${i}`));
    const { store, reach } = memStore(rows);
    let n = 0;
    const call = vi.fn(async (o: { prompt: string }) => {
      if (++n === 2) throw new UsageStopError('five-hour window at 50%');
      return { text: reply(o.prompt) };
    });
    const out = await runReachAgent(cfg, acc, gov, { store, call: call as never, batchSize: 2, concurrency: 1 });
    expect(reach.size).toBe(2);
    expect(out).toMatchObject({ scored: 2, usageStop: true, stopReason: 'five-hour window at 50%' });
  });

  it('defers questions the model keeps skipping and does not loop on them', async () => {
    const rows = [q('a'), q('b'), q('c')];
    const { store, reach } = memStore(rows);
    const call = vi.fn(async (o: { prompt: string }) => ({ text: reply(o.prompt, () => 30, (id) => id !== 'b') }));
    const out = await runReachAgent(cfg, acc, gov, { store, call: call as never, batchSize: 3, concurrency: 1 });
    expect(reach.has('b')).toBe(false);
    // NOT "bank fully scored": the launcher would end backfill mode with b still unscored.
    expect(out).toMatchObject({ scored: 2, deferred: 1, stopReason: 'scored all but 1 deferred (retried next run)' });
    expect(call).toHaveBeenCalledTimes(2); // batch + one retry for b, then the cursor moves past it
  });

  it('stops after N failed batches in a row', async () => {
    const rows = Array.from({ length: 20 }, (_, i) => q(`q${i}`));
    const { store } = memStore(rows);
    const call = vi.fn(async () => ({ text: 'garbage' }));
    const out = await runReachAgent(cfg, acc, gov, {
      store, call: call as never, batchSize: 2, concurrency: 1, maxConsecutiveFailed: 3,
    });
    expect(out.stopReason).toBe('3 failed batches in a row');
    expect(out.scored).toBe(0);
    expect(call).toHaveBeenCalledTimes(6); // 3 batches x 2 tries
  });

  it('a write error stops the run', async () => {
    const rows = [q('a'), q('b'), q('c'), q('d')];
    const { store } = memStore(rows);
    (store.write as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('reach write failed for a: boom'));
    const call = vi.fn(async (o: { prompt: string }) => ({ text: reply(o.prompt) }));
    const out = await runReachAgent(cfg, acc, gov, { store, call: call as never, batchSize: 2, concurrency: 1 });
    expect(out.stopReason).toBe('reach write failed for a: boom');
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('pages past more deferred questions than one page holds (no false "done", no loop)', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => q(`q${i}`));
    const { store, reach } = memStore(rows);
    // the model never rates the first 20 (newest); the 10 oldest are fine
    const bad = new Set(rows.slice(0, 20).map((r) => r.id));
    const call = vi.fn(async (o: { prompt: string }) => ({ text: reply(o.prompt, () => 60, (id) => !bad.has(id)) }));
    const out = await runReachAgent(cfg, acc, gov, { store, call: call as never, batchSize: 2, concurrency: 1, maxConsecutiveFailed: 99 });
    expect(reach.size).toBe(10);
    expect(out).toMatchObject({ scored: 10, deferred: 20 });
    expect(out.stopReason).toMatch(/^scored all but 20 deferred/);
  });

  it('a late twin copies its scored sibling instead of calling the model', async () => {
    const rows = [q('late', 'k1'), q('other', 'k2')];
    const { store, reach } = memStore(rows, {}, { k1: 33 });
    const call = vi.fn(async (o: { prompt: string }) => ({ text: reply(o.prompt, () => 70) }));
    const out = await runReachAgent(cfg, acc, gov, { store, call: call as never, batchSize: 5, concurrency: 1 });
    expect(Object.fromEntries(reach)).toEqual({ late: 33, other: 70 });
    expect(call.mock.calls.map((c) => c[0].prompt).join('\n')).not.toContain('Question late?');
    expect(out).toMatchObject({ scored: 1, twinsFilled: 1, stopReason: 'bank fully scored' });
  });

  it('since: only questions created at or after it are scored (generate-cycle step never drains the backlog)', async () => {
    const rows = [q('new1', 'n1', '2026-12-25T02:00:00.000Z'), q('new2', 'n2', '2026-12-25T01:00:00.000Z'), q('old', 'o', '2026-11-01T00:00:00.000Z')];
    const { store, reach } = memStore(rows);
    const call = vi.fn(async (o: { prompt: string }) => ({ text: reply(o.prompt) }));
    await runReachAgent(cfg, acc, gov, { store, call: call as never, since: new Date('2026-12-25T00:40:00Z') });
    expect([...reach.keys()].sort()).toEqual(['new1', 'new2']);
  });

  it('parses a bare array even when the model adds bracketed prose', () => {
    expect([...parseReply('[{"n":1,"reach":40}]', 1)]).toEqual([[1, 40]]);
    expect([...parseReply('Here [see below]:\n[{"n":1,"reach":40}]\nDone [ok]', 1)]).toEqual([[1, 40]]);
  });

  it('empty queue: nothing called', async () => {
    const { store } = memStore([]);
    const call = vi.fn();
    const out = await runReachAgent(cfg, acc, gov, { store, call: call as never });
    expect(call).not.toHaveBeenCalled();
    expect(out).toMatchObject({ scored: 0, stopReason: 'bank fully scored' });
  });
});
