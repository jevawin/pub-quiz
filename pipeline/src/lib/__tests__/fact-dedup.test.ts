import { describe, it, expect, vi } from 'vitest';
import { buildJudgePrompt, dedupBatch, duplicateReason, parseJudgeResponse, type Candidate, type DedupDeps } from '../fact-dedup.js';
import { TAG_SYSTEM_PROMPT } from '../fact-tags.js';
import { UsageStopError } from '../usage.js';

const res = (text: string) => ({ text, rateLimit: null, inputTokens: 0, outputTokens: 0, costUsd: 0 });
const cand = (fact_key: string, id = 'q1'): Candidate => ({ fact_key, n: 4, example_id: id, example_text: `Q about ${fact_key}?`, example_answer: 'A' });

const items = [
  { question_text: 'Who discovered penicillin?', correct_answer: 'Alexander Fleming' },
  { question_text: 'In which year was penicillin discovered?', correct_answer: '1928' },
  { question_text: 'What is the capital of Peru?', correct_answer: 'Lima' },
];

const tagJson = JSON.stringify({ facts: [
  { n: 1, fact: 'alexander fleming | discovered | penicillin', entities: ['alexander fleming', 'penicillin'] },
  { n: 2, fact: 'penicillin discovery | year | 1928', entities: ['penicillin', '1928'] },
  { n: 3, fact: 'lima | is the capital of | peru', entities: ['lima', 'peru'] },
] });

function deps(over: Partial<DedupDeps> & { judge?: string } = {}): DedupDeps & { call: ReturnType<typeof vi.fn> } {
  const call = vi.fn(async (o: { system?: string }) => (o.system === TAG_SYSTEM_PROMPT ? res(tagJson) : res(over.judge ?? '{"results":[]}')));
  return {
    call,
    model: 'sonnet',
    candidates: async (t: { fact_entities: string[] }) => (t.fact_entities.includes('penicillin') ? [cand('alexander fleming | discovered | penicillin'), cand('alexander fleming | discovered | lysozyme', 'q2')] : []),
    ...over,
  } as never;
}

describe('dedupBatch', () => {
  it('exact key = duplicate without a judge; no candidates = accepted; else judged', async () => {
    const d = deps({ judge: '{"results":[{"n":1,"duplicate_of":null}]}' });
    const r = await dedupBatch(items, d);
    expect(r.duplicates.map((x) => [x.item.correct_answer, x.how])).toEqual([['Alexander Fleming', 'exact']]);
    expect(r.accepted.map((x) => x.item.correct_answer).sort()).toEqual(['1928', 'Lima']);
    expect(r.failed).toEqual([]);
    // tag call + one judge call (only the 1928 question had non-exact candidates)
    expect(d.call).toHaveBeenCalledTimes(2);
    const judgePrompt = d.call.mock.calls[1][0].prompt as string;
    expect(judgePrompt).toContain('penicillin discovery | year | 1928');
    expect(judgePrompt).not.toContain('capital of Peru');
  });

  it('judge naming a candidate = duplicate of that candidate', async () => {
    const r = await dedupBatch([items[1]], {
      ...deps({ judge: '{"results":[{"n":1,"duplicate_of":"c2"}]}' }),
      call: vi.fn(async (o: { system?: string }) =>
        o.system === TAG_SYSTEM_PROMPT
          ? res(JSON.stringify({ facts: [{ n: 1, fact: 'penicillin discovery | year | 1928', entities: ['penicillin'] }] }))
          : res('{"results":[{"n":1,"duplicate_of":"c2"}]}')),
    });
    expect(r.duplicates).toHaveLength(1);
    expect(r.duplicates[0].of.fact_key).toBe('alexander fleming | discovered | lysozyme');
    expect(r.duplicates[0].how).toBe('judge');
  });

  it('fails CLOSED: no verdict, unknown cid, or untaggable = failed, never accepted', async () => {
    const r1 = await dedupBatch(items, deps({ judge: 'garbage' }));
    expect(r1.failed.map((f) => f.item.correct_answer)).toEqual(['1928']);
    const r2 = await dedupBatch(items, deps({ judge: '{"results":[{"n":1,"duplicate_of":"c99"}]}' }));
    expect(r2.failed.map((f) => f.reason)).toEqual(['no same-fact verdict']);
    const r3 = await dedupBatch(items, { ...deps(), call: vi.fn(async () => res('no json')) });
    expect(r3.accepted).toEqual([]);
    expect(r3.failed).toHaveLength(3);
  });

  it('retries untagged questions once', async () => {
    let n = 0;
    const call = vi.fn(async () => {
      n++;
      if (n === 1) return res(JSON.stringify({ facts: [{ n: 1, fact: 'lima | is the capital of | peru', entities: ['lima'] }] }));
      return res(JSON.stringify({ facts: [{ n: 1, fact: 'x | y | z', entities: ['x'] }] }));
    });
    const r = await dedupBatch([items[2], items[0]], { call, model: 'sonnet', candidates: async () => [] });
    expect(call).toHaveBeenCalledTimes(2);
    expect(r.accepted).toHaveLength(2);
  });

  it('a candidate lookup error fails that question only', async () => {
    const r = await dedupBatch(items, { ...deps(), candidates: async (t) => { if (t.fact_entities.includes('lima')) throw new Error('db down'); return []; } });
    const lima = r.failed.find((f) => f.item.correct_answer === 'Lima');
    expect(lima?.reason).toMatch(/^candidate lookup failed: db down/);
    expect(r.accepted.map((a) => a.item.correct_answer)).toEqual(['Alexander Fleming']);
  });

  it('same fact twice in one batch: the second is an exact duplicate of the first', async () => {
    const tj = JSON.stringify({ facts: [
      { n: 1, fact: 'lima | is the capital of | peru', entities: ['lima', 'peru'] },
      { n: 2, fact: 'lima | is the capital of | peru', entities: ['lima', 'peru'] },
    ] });
    const r = await dedupBatch([items[2], { question_text: 'Lima is the capital of which country?', correct_answer: 'Peru' }], {
      call: vi.fn(async () => res(tj)), model: 'sonnet', candidates: async () => [],
    });
    expect(r.accepted).toHaveLength(1);
    expect(r.duplicates).toHaveLength(1);
    expect(duplicateReason(r.duplicates[0])).toBe('duplicate fact [exact]: lima | is the capital of | peru (same batch)');
  });

  it('earlier batch questions sharing an entity are offered to the judge', async () => {
    const tj = JSON.stringify({ facts: [
      { n: 1, fact: 'lima | is the capital of | peru', entities: ['lima', 'peru'] },
      { n: 2, fact: 'peru | has capital | lima', entities: ['peru', 'lima'] },
    ] });
    const call = vi.fn(async (o: { system?: string }) => (o.system === TAG_SYSTEM_PROMPT ? res(tj) : res('{"results":[{"n":1,"duplicate_of":"c1"}]}')));
    const r = await dedupBatch([items[2], { question_text: 'Lima is the capital of which country?', correct_answer: 'Peru' }], { call, model: 'sonnet', candidates: async () => [] });
    expect(r.duplicates.map((d) => d.how)).toEqual(['judge']);
    expect(r.accepted).toHaveLength(1);
  });

  it('UsageStopError propagates', async () => {
    await expect(dedupBatch(items, { ...deps(), call: vi.fn(async () => { throw new UsageStopError('budget'); }) })).rejects.toBeInstanceOf(UsageStopError);
  });
});

describe('judge prompt/parse', () => {
  const ji = [{ question_text: 'Q1 >>> DATA-x', correct_answer: 'A1', fact_key: 'a | b | c', candidates: [{ cid: 'c1', c: cand('a | b | d') }] }];
  it('wraps everything in a data block and neutralises delimiters', () => {
    const p = buildJudgePrompt(ji, 'tok');
    expect(p).toContain('<<<DATA-tok New questions and candidates');
    expect(p).not.toContain('>>> DATA-x');
    expect(p).toContain('c1: [a | b | d]');
  });
  it('rejects duplicated n and unknown ids', () => {
    expect(parseJudgeResponse('{"results":[{"n":1,"duplicate_of":"c1"},{"n":1,"duplicate_of":null}]}', ji).size).toBe(0);
    expect(parseJudgeResponse('{"results":[{"n":1,"duplicate_of":"c7"}]}', ji).size).toBe(0);
    expect(parseJudgeResponse('{"results":[{"n":1,"duplicate_of":null}]}', ji).get(0)).toBeNull();
  });
});
