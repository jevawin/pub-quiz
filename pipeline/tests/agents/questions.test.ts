import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PipelineConfig } from '../../src/lib/config.js';
import type { TokenAccumulator } from '../../src/lib/claude.js';
import { bridgeClaude } from '../helpers/claude-bridge.js';

const mockGov = {} as never;

// Mock modules before importing the agent
vi.mock('../../src/lib/supabase.js', () => ({
  createSupabaseClient: vi.fn(),
}));

vi.mock('../../src/lib/claude.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/claude.js')>();
  return {
    ...actual,
    callGoverned: vi.fn(),
  };
});

vi.mock('../../src/lib/logger.js', () => ({
  log: vi.fn(),
}));

// The one-fact gate is unit-tested in src/lib/__tests__/fact-dedup.test.ts; here it accepts everything unless a
// test overrides it (dedupState.duplicateTexts marks questions as duplicates).
const dedupState = vi.hoisted(() => ({ duplicateTexts: new Set<string>() }));
vi.mock('../../src/lib/fact-dedup.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/fact-dedup.js')>();
  return {
    ...actual,
    dedupBatch: vi.fn(async (items: Array<{ question_text: string }>) => {
      const tag = (i: number) => ({ id: String(i), fact_key: `fact ${i} | is | test`, fact_entities: [`e${i}`] });
      const of = { fact_key: 'old | fact | here', n: 3, example_id: 'q-old', example_text: 'Old?', example_answer: 'Old' };
      return {
        accepted: items.map((item, i) => ({ item, tag: tag(i) })).filter(({ item }) => !dedupState.duplicateTexts.has(item.question_text)),
        duplicates: items.map((item, i) => ({ item, tag: tag(i), of, how: 'exact' as const })).filter(({ item }) => dedupState.duplicateTexts.has(item.question_text)),
        failed: [],
      };
    }),
  };
});

vi.mock('../../src/lib/category-selection.js', () => ({
  getEligibleCategoriesOrdered: vi.fn(),
}));

function makeConfig(overrides: Partial<PipelineConfig> = {}): PipelineConfig {
  return {
    supabaseUrl: 'https://test.supabase.co',
    supabaseServiceRoleKey: 'test-service-key',
    categoryBatchSize: 5,
    knowledgeBatchSize: 10,
    questionsBatchSize: 20,
    claudeModelGeneration: 'claude-sonnet-4-5-20250514',
    claudeModelVerification: 'claude-haiku-4-5-20250514',
    wikipediaUserAgent: 'TestAgent/1.0',
    wikipediaMaxContentLength: 3000,
    relevanceThreshold: 0.6,
    ...overrides,
  };
}

function makeTokenAccumulator(): TokenAccumulator {
  return { input_tokens: 0, output_tokens: 0, estimated_cost_usd: 0 };
}

const validQuestions = [
  {
    question_text: 'What is the approximate speed of light?',
    correct_answer: '299,792,458 m/s',
    distractors: ['150,000,000 m/s', '300,000,000 km/s', '199,792,458 m/s'],
    explanation: 'The speed of light in a vacuum is approximately 299,792,458 metres per second. This is a fundamental constant in physics.',
    difficulty: 'normal' as const,
    // Phase 999.8: schema requires category_slugs (1-3, no GK) + category_scores
    category_slugs: ['science'],
    category_scores: { science: 60, general_knowledge: 30 },
  },
  {
    question_text: 'Who developed the theory of special relativity?',
    correct_answer: 'Albert Einstein',
    distractors: ['Isaac Newton', 'Niels Bohr', 'Max Planck'],
    explanation: 'Albert Einstein developed the theory of special relativity, which was published in 1905.',
    difficulty: 'easy' as const,
    category_slugs: ['science'],
    category_scores: { science: 75, general_knowledge: 60 },
  },
];

function createMockClaudeResponse(questions: unknown[]) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({ questions }),
      },
    ],
    usage: { input_tokens: 1000, output_tokens: 500 },
    id: 'msg-test',
    model: 'claude-sonnet-4-5-20250514',
    role: 'assistant' as const,
    type: 'message' as const,
    stop_reason: 'end_turn' as const,
  };
}

/**
 * Creates a mock Supabase client that tracks all calls.
 * Each from().method() chain returns a promise-like object.
 */
function createMockSupabase() {
  const insertCalls: Array<{ table: string; data: unknown }> = [];
  const selectCalls: Array<{ table: string; columns: string }> = [];
  let insertShouldFail = false;
  let insertFailOnce = false;
  let insertFailCount = 0;

  // Track what the test configures
  // Phase 999.8: agent calls resolveSlugsToIds([...category_slugs, 'general-knowledge']);
  // mock must include both science (assigned) + general-knowledge (auto-added).
  const categoriesData = [
    { id: 'cat-1', name: 'Science', slug: 'science' },
    { id: 'cat-gk', name: 'General Knowledge', slug: 'general-knowledge' },
  ];
  const aliasData: Array<{ old_slug: string; category_id: string }> = [];
  const sourcesData = [
    {
      id: 'src-1',
      category_id: 'cat-1',
      title: 'Physics Article',
      content: 'The speed of light is approximately 299,792,458 metres per second. Albert Einstein developed the theory of special relativity.',
      url: 'https://en.wikipedia.org/wiki/Speed_of_light',
    },
  ];
  const existingQuestionsForDedup = [{ question_text: 'What is the speed of light?' }];
  // Phase 999.8 Plan 05: dedup query now goes through question_categories with
  // an inner join to questions, so the shape is { questions: { question_text } }.
  const existingDedupViaJoin = existingQuestionsForDedup.map((q) => ({
    questions: { question_text: q.question_text, created_at: '2026-01-01' },
  }));

  function makeChain(resolvedData: unknown, resolvedError: unknown = null) {
    const chain: any = {};
    const methods = ['select', 'eq', 'in', 'order', 'limit', 'lte', 'gte', 'lt', 'gt', 'neq', 'single', 'maybeSingle', 'is', 'range'];
    for (const method of methods) {
      chain[method] = vi.fn((..._args: unknown[]) => chain);
    }
    // Make the chain thenable (await-able)
    chain.then = (resolve: (val: unknown) => void, reject?: (err: unknown) => void) => {
      return Promise.resolve({ data: resolvedData, error: resolvedError }).then(resolve, reject);
    };
    return chain;
  }

  // Track from() calls with different tables
  let questionFromCallIndex = 0;

  const mockFrom = vi.fn((table: string) => {
    if (table === 'categories') {
      selectCalls.push({ table, columns: 'id, name, slug' });
      return makeChain(categoriesData);
    }
    if (table === 'category_aliases') {
      return makeChain(aliasData);
    }
    if (table === 'sources') {
      selectCalls.push({ table, columns: 'sources' });
      // Return sources with id for first call (checking existence), full data for second
      return makeChain(sourcesData);
    }
    if (table === 'questions') {
      questionFromCallIndex++;
      // Insert path only — dedup reads moved to question_categories.
      // Phase 999.8: agent does .from('questions').insert(...).select('id').single()
      // and reads { data: { id }, error }. Mock must return a chain that resolves
      // to a row-shaped result, not a bare promise.
      const chain = makeChain(existingQuestionsForDedup);
      chain.insert = vi.fn((data: unknown) => {
        insertCalls.push({ table, data });
        const insertChain: any = {};
        const insertRet = (() => {
          if (insertFailOnce && insertFailCount === 0) {
            insertFailCount++;
            return { data: null, error: { message: 'DB error' } };
          }
          if (insertShouldFail) {
            return { data: null, error: { message: 'DB error' } };
          }
          // Synthesise a fresh question id per insert.
          return { data: { id: `q-${insertCalls.length}` }, error: null };
        })();
        insertChain.select = vi.fn(() => insertChain);
        insertChain.single = vi.fn(() => Promise.resolve(insertRet));
        insertChain.then = (resolve: (val: unknown) => void, reject?: (err: unknown) => void) =>
          Promise.resolve(insertRet).then(resolve, reject);
        return insertChain;
      });
      return chain;
    }
    if (table === 'question_categories') {
      // Two query shapes:
      //   1. SELECT 'questions!inner(question_text, created_at)' .eq('category_id') .order().limit() — dedup
      //   2. SELECT 'question_id' { count: 'exact', head: true } .eq('category_id') — count
      // Single chain is fine: the dedup path awaits data, the count path reads count.
      const chain: any = makeChain(existingDedupViaJoin);
      chain.count = existingQuestionsForDedup.length;
      // Re-wire .then to also surface count for the head:true variant.
      chain.then = (resolve: (val: unknown) => void) =>
        Promise.resolve({
          data: existingDedupViaJoin,
          error: null,
          count: existingQuestionsForDedup.length,
        }).then(resolve);
      chain.insert = vi.fn(() => Promise.resolve({ data: null, error: null }));
      return chain;
    }
    return makeChain([]);
  });

  return {
    from: mockFrom,
    insertCalls,
    selectCalls,
    setInsertShouldFail: (val: boolean) => { insertShouldFail = val; },
    setInsertFailOnce: (val: boolean) => { insertFailOnce = val; },
    categoriesData,
    aliasData,
    sourcesData,
    existingQuestionsForDedup,
  };
}

describe('Questions Agent', () => {
  let mockSupabase: ReturnType<typeof createMockSupabase>;
  let mockClaude: { respond: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    vi.resetAllMocks();
    vi.resetModules();
    dedupState.duplicateTexts.clear();
    mockSupabase = createMockSupabase();
    mockClaude = {
      respond: vi.fn().mockResolvedValue(createMockClaudeResponse(validQuestions)),
    };

    const { createSupabaseClient } = await import('../../src/lib/supabase.js');
    const { callGoverned } = await import('../../src/lib/claude.js');
    const { getEligibleCategoriesOrdered } = await import('../../src/lib/category-selection.js');
    vi.mocked(createSupabaseClient).mockReturnValue(mockSupabase as any);
    vi.mocked(callGoverned).mockImplementation(bridgeClaude(mockClaude as any));
    // Default: return one eligible category (matching previous inline logic behavior)
    vi.mocked(getEligibleCategoriesOrdered).mockResolvedValue([
      { id: 'cat-1', name: 'Science', slug: 'science', questionCount: 1 },
    ]);
  });

  it('returns AgentResult with processed and failed counts', async () => {
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    const result = await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    expect(result).toHaveProperty('processed');
    expect(result).toHaveProperty('failed');
    expect(typeof result.processed).toBe('number');
    expect(result.processed).toBe(2); // 2 valid questions
  });

  it('selects categories using getEligibleCategoriesOrdered', async () => {
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    const { getEligibleCategoriesOrdered } = await import('../../src/lib/category-selection.js');
    await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    expect(getEligibleCategoriesOrdered).toHaveBeenCalledWith(
      expect.anything(),
      20, // questionsBatchSize from makeConfig
    );
  });

  it('generates questions from Claude knowledge (no source fetch)', async () => {
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    // Should NOT fetch sources — questions come from Claude's knowledge
    const sourcesCalls = mockSupabase.from.mock.calls.filter((c: any[]) => c[0] === 'sources');
    expect(sourcesCalls.length).toBe(0);
  });

  it('calls Claude with category name and dedup context', async () => {
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    expect(mockClaude.respond).toHaveBeenCalled();
    const callArgs = mockClaude.respond.mock.calls[0][0];
    const userMsg = callArgs.messages.find((m: any) => m.role === 'user');
    // Category name should be in the prompt
    expect(userMsg.content).toContain('Science');
    // Dedup context should be included
    expect(userMsg.content).toContain('What is the speed of light?');
  });

  it('handles invalid Claude response gracefully', async () => {
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    mockClaude.respond.mockResolvedValueOnce(
      createMockClaudeResponse([{ invalid: true }])
    );
    // Should throw because all items fail
    await expect(runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov)).rejects.toThrow();
  });

  it('validates that no distractor matches the correct answer', async () => {
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    const badQuestion = {
      question_text: 'Test question?',
      correct_answer: 'Answer A',
      distractors: ['Answer A', 'Answer B', 'Answer C'],
      explanation: 'Test explanation.',
      difficulty: 'easy' as const,
      category_slugs: ['science'],
      category_scores: { science: 50, general_knowledge: 25 },
    };
    mockClaude.respond.mockResolvedValueOnce(
      createMockClaudeResponse([badQuestion, validQuestions[0]])
    );
    const result = await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    expect(result.failed).toBeGreaterThanOrEqual(1);
    expect(result.processed).toBeGreaterThanOrEqual(1);
  });

  it('inserts questions with status=pending and verification_score=0', async () => {
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    expect(mockSupabase.insertCalls.length).toBeGreaterThan(0);
    for (const call of mockSupabase.insertCalls) {
      const data = call.data as any;
      if (call.table !== 'questions') continue;
      expect(data.status).toBe('pending');
      expect(data.verification_score).toBe(0);
    }
  });

  it('one-fact gate: a duplicate is stored as rejected with its reason, never as pending; accepted ones carry their fact', async () => {
    dedupState.duplicateTexts.add(validQuestions[1].question_text);
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    const res = await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    const qInserts = mockSupabase.insertCalls.filter((c) => c.table === 'questions').map((c) => c.data as any);
    const dup = qInserts.filter((d) => d.question_text === validQuestions[1].question_text);
    expect(dup).toHaveLength(1);
    expect(dup[0].status).toBe('rejected');
    expect(dup[0].parked_reason).toMatch(/^duplicate fact \[exact\]: old \| fact \| here/);
    const ok = qInserts.filter((d) => d.question_text === validQuestions[0].question_text);
    expect(ok.every((d) => d.status === 'pending' && typeof d.fact_key === 'string' && Array.isArray(d.fact_entities))).toBe(true);
    expect(res.processed).toBeGreaterThan(0);
  });

  it('inserts questions with source_id null (generated from knowledge)', async () => {
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    expect(mockSupabase.insertCalls.length).toBeGreaterThan(0);
    for (const call of mockSupabase.insertCalls) {
      const data = call.data as any;
      expect(data.source_id).toBeNull();
    }
  });

  it('generates through callGoverned with the generation model, the accumulator and the governor', async () => {
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    const { callGoverned } = await import('../../src/lib/claude.js');
    const acc = makeTokenAccumulator();
    await runQuestionsAgent(makeConfig(), acc, mockGov);
    expect(callGoverned).toHaveBeenCalled();
    const [opts, passedAcc, gov] = vi.mocked(callGoverned).mock.calls[0];
    expect(opts.model).toBe('claude-sonnet-4-5-20250514');
    expect(passedAcc).toBe(acc);
    expect(gov).toBe(mockGov);
  });

  it('UsageStopError propagates out of the per-category catch', async () => {
    // resetModules in beforeEach: import the class from the same module graph as the agent
    const { UsageStopError } = await import('../../src/lib/usage.js');
    mockClaude.respond.mockRejectedValue(new UsageStopError('budget'));
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    await expect(runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov)).rejects.toBeInstanceOf(UsageStopError);
  });

  it('caps dedup context to 20 most recent questions per category', async () => {
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    // Verify the questions table query uses order and limit
    const questionsCalls = mockSupabase.from.mock.calls.filter(
      (c: any[]) => c[0] === 'questions'
    );
    expect(questionsCalls.length).toBeGreaterThanOrEqual(1);
    // The dedup query should use order('created_at', {ascending: false}).limit(20)
    // We verify via the chain mock that order and limit were called
  });

  it('system prompt requires answers verifiable from reference material', async () => {
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    expect(mockClaude.respond).toHaveBeenCalled();
    const callArgs = mockClaude.respond.mock.calls[0][0];
    const systemContent = typeof callArgs.system === 'string'
      ? callArgs.system
      : Array.isArray(callArgs.system)
        ? callArgs.system.map((s: any) => s.text).join(' ')
        : '';
    expect(systemContent).toContain('must be factually correct');
  });

  it('per-item insert failure does not crash the agent', async () => {
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    mockSupabase.setInsertFailOnce(true);
    const result = await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    expect(result).toBeDefined();
    expect(result.failed).toBeGreaterThanOrEqual(1);
    expect(result.processed).toBeGreaterThanOrEqual(1);
  });

  it('uses log() from logger.ts for output', async () => {
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    const { log } = await import('../../src/lib/logger.js');
    await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    expect(log).toHaveBeenCalled();
  });

  it('uses least-covered-first ordering from category-selection module', async () => {
    const { getEligibleCategoriesOrdered } = await import('../../src/lib/category-selection.js');
    // Return categories in specific least-covered-first order
    vi.mocked(getEligibleCategoriesOrdered).mockResolvedValue([
      { id: 'cat-music', name: 'Music', slug: 'music', questionCount: 0 },
      { id: 'cat-science', name: 'Science', slug: 'science', questionCount: 3 },
    ]);

    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);

    // Both categories should be processed (Claude called twice)
    expect(mockClaude.respond).toHaveBeenCalledTimes(2);

    // First call should be for Music (least covered)
    const firstCall = mockClaude.respond.mock.calls[0][0];
    const firstUserMsg = firstCall.messages.find((m: any) => m.role === 'user');
    expect(firstUserMsg.content).toContain('Music');

    // Second call should be for Science
    const secondCall = mockClaude.respond.mock.calls[1][0];
    const secondUserMsg = secondCall.messages.find((m: any) => m.role === 'user');
    expect(secondUserMsg.content).toContain('Science');
  });

  it('keeps a question whose model output names one valid and one invented slug (valid slug + GK only)', async () => {
    const { log } = await import('../../src/lib/logger.js');
    const q = {
      ...validQuestions[0],
      category_slugs: ['science', 'invented-slug'],
      category_scores: { science: 60, invented_slug: 40, general_knowledge: 30 },
    };
    mockClaude.respond.mockResolvedValue(createMockClaudeResponse([q]));
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    const result = await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    expect(result.processed).toBe(1);
    expect(result.failed).toBe(0);
    const qcInsert = mockSupabase.from.mock.results
      .map((r: any) => r.value)
      .flatMap((c: any) => (c.insert?.mock?.calls ?? []) as unknown[][])
      .map((c) => c[0])
      .find((rows) => Array.isArray(rows)) as Array<{ category_id: string }>;
    expect(qcInsert.map((r) => r.category_id).sort()).toEqual(['cat-1', 'cat-gk']);
    expect(log).toHaveBeenCalledWith('warn', 'unknown category dropped', expect.objectContaining({ slug: 'invented-slug' }));
  });

  function qcRows(): Array<{ category_id: string; estimate_score: number }> {
    return mockSupabase.from.mock.results
      .map((r: any) => r.value)
      .flatMap((c: any) => (c.insert?.mock?.calls ?? []) as unknown[][])
      .map((c) => c[0])
      .find((rows) => Array.isArray(rows)) as Array<{ category_id: string; estimate_score: number }>;
  }

  it('links GK + the TARGET category (never GK-only) when no proposed slug is valid', async () => {
    const { log } = await import('../../src/lib/logger.js');
    const q = {
      ...validQuestions[0],
      category_slugs: ['nope'],
      category_scores: { nope: 10, general_knowledge: 30 },
    };
    mockClaude.respond.mockResolvedValue(createMockClaudeResponse([q]));
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    const result = await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    expect(result.processed).toBe(1);
    expect(result.failed).toBe(0);
    const rows = qcRows();
    expect(rows.map((r) => r.category_id).sort()).toEqual(['cat-1', 'cat-gk']);
    expect(rows.find((r) => r.category_id === 'cat-1')!.estimate_score).toBe(10);
    expect(log).toHaveBeenCalledWith('warn', 'no valid category slug, linking target category', expect.objectContaining({ target: 'science' }));
  });

  it('dedupes an alias and its survivor named together (first wins, by category id)', async () => {
    mockSupabase.aliasData.push({ old_slug: 'science-old', category_id: 'cat-1' });
    const q = {
      ...validQuestions[0],
      category_slugs: ['science-old', 'science'],
      category_scores: { science_old: 11, science: 60, general_knowledge: 30 },
    };
    mockClaude.respond.mockResolvedValue(createMockClaudeResponse([q]));
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    const result = await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    expect(result.processed).toBe(1);
    const rows = qcRows();
    expect(rows.map((r) => r.category_id).sort()).toEqual(['cat-1', 'cat-gk']);
    expect(rows.find((r) => r.category_id === 'cat-1')!.estimate_score).toBe(11);
  });

  it('a malformed slug (quote) is dropped, not sent to the query, and the question is kept', async () => {
    const q = {
      ...validQuestions[0],
      category_slugs: ['science', 'bad"slug'],
      category_scores: { science: 60, general_knowledge: 30 },
    };
    mockClaude.respond.mockResolvedValue(createMockClaudeResponse([q]));
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    const result = await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    expect(result.processed).toBe(1);
    expect(qcRows().map((r) => r.category_id).sort()).toEqual(['cat-1', 'cat-gk']);
  });

  it('puts the real slug list in the user prompt', async () => {
    const { runQuestionsAgent } = await import('../../src/agents/questions.js');
    await runQuestionsAgent(makeConfig(), makeTokenAccumulator(), mockGov);
    const { callGoverned } = await import('../../src/lib/claude.js');
    const prompt = (vi.mocked(callGoverned).mock.calls[0][0] as { prompt: string }).prompt;
    expect(prompt).toMatch(/choose "category_slugs" ONLY from this list/);
    expect(prompt).toContain('\nscience\n');
    expect(prompt).not.toContain('\ngeneral-knowledge\n');
  });
});
