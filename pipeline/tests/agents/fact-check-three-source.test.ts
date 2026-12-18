import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PipelineConfig } from '../../src/lib/config.js';

const state = vi.hoisted(() => ({
  updates: [] as Array<{ id: string; data: any }>,
  pending: [] as any[],
  verdicts: new Map<string, any>(),
}));

vi.mock('../../src/lib/logger.js', () => ({ log: vi.fn() }));
vi.mock('../../src/lib/claude.js', async (orig) => ({ ...(await orig<typeof import('../../src/lib/claude.js')>()), callGoverned: vi.fn() }));
vi.mock('../../src/lib/supabase.js', () => ({
  createSupabaseClient: () => ({
    from: () => {
      const chain: any = {};
      for (const m of ['select', 'eq', 'in', 'order', 'limit']) chain[m] = () => chain;
      chain.then = (res: any, rej: any) => Promise.resolve({ data: state.pending, error: null }).then(res, rej);
      chain.update = (data: any) => ({
        eq: (_k: string, id: string) => {
          state.updates.push({ id, data });
          return Promise.resolve({ data: null, error: null });
        },
      });
      return chain;
    },
  }),
}));
vi.mock('../../src/lib/three-source.js', async (orig) => {
  const actual = await orig<typeof import('../../src/lib/three-source.js')>();
  return {
    ...actual,
    threeSourceCheck: vi.fn(async (q: { id: string }) => {
      const v = state.verdicts.get(q.id);
      if (v instanceof Error) throw v;
      return v;
    }),
  };
});

const cfg = { supabaseUrl: 'u', supabaseServiceRoleKey: 'k', claudeModelAudit: 'opus', wikipediaUserAgent: 'ua' } as unknown as PipelineConfig;
const q = (id: string) => ({ id, question_text: `Who is ${id}?`, correct_answer: 'Someone', distractors: ['A', 'B', 'C'], fact_entities: ['someone'] });
const v = (ok: boolean, score = 3) => ({ ok, score, reason: ok ? 'fine' : 'not confirmed' });

describe('Fact-Check Agent — three-source mode (default)', () => {
  beforeEach(() => {
    vi.resetModules();
    state.updates = [];
    state.verdicts.clear();
    state.pending = [q('pass'), q('nope'), q('infra')];
  });

  it('pass -> verified with weakest score + verdicts; fail -> rejected with reason; infra error -> left pending', async () => {
    const { CheckInfraError } = await import('../../src/lib/three-source.js');
    state.verdicts.set('pass', { version: 'three-source-v1', pass: true, failed_at: null, own: v(true, 3), wikipedia: v(true, 2), web: v(true, 3) });
    state.verdicts.set('nope', { version: 'three-source-v1', pass: false, failed_at: 'web', own: v(true), wikipedia: v(true), web: v(false, 0) });
    state.verdicts.set('infra', new CheckInfraError('wikipedia', '503'));
    const { runFactCheckAgent } = await import('../../src/agents/fact-check.js');
    const r = await runFactCheckAgent(cfg, { input_tokens: 0, output_tokens: 0, estimated_cost_usd: 0 }, {} as never);
    expect(r).toEqual({ processed: 1, failed: 1 });
    const byId = new Map(state.updates.map((u) => [u.id, u.data]));
    expect(byId.get('pass')).toMatchObject({ status: 'verified', verification_score: 2 });
    expect(byId.get('pass').fact_check_sources.pass).toBe(true);
    expect(byId.get('nope')).toMatchObject({ status: 'rejected', verification_score: 0, parked_reason: 'fact-check failed [web]: not confirmed' });
    expect(byId.has('infra')).toBe(false);
  });

  it('UsageStopError propagates', async () => {
    const { UsageStopError } = await import('../../src/lib/usage.js');
    state.pending = [q('x')];
    state.verdicts.set('x', new UsageStopError('budget'));
    const { runFactCheckAgent } = await import('../../src/agents/fact-check.js');
    await expect(runFactCheckAgent(cfg, { input_tokens: 0, output_tokens: 0, estimated_cost_usd: 0 }, {} as never)).rejects.toBeInstanceOf(UsageStopError);
  });

  it('every check deferred by infra errors -> the agent throws (so the run reports it)', async () => {
    const { CheckInfraError } = await import('../../src/lib/three-source.js');
    state.pending = [q('a')];
    state.verdicts.set('a', new CheckInfraError('web', 'timeout'));
    const { runFactCheckAgent } = await import('../../src/agents/fact-check.js');
    await expect(runFactCheckAgent(cfg, { input_tokens: 0, output_tokens: 0, estimated_cost_usd: 0 }, {} as never)).rejects.toThrow(/infrastructure/);
  });
});
