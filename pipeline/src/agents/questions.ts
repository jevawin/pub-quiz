import { PipelineConfig } from '../lib/config.js';
import { callGoverned, extractJson } from '../lib/claude.js';
import type { TokenAccumulator } from '../lib/claude.js';
import { UsageStopError, type UsageGovernor } from '../lib/usage.js';
import { createSupabaseClient } from '../lib/supabase.js';
import { QuestionBatchSchema } from '../lib/schemas.js';
import { log } from '../lib/logger.js';
import { newToken } from '../lib/data-block.js';
import { loadRules, renderGuidanceBlock } from '../lib/owner-guidance.js';
import { getEligibleCategoriesOrdered } from '../lib/category-selection.js';
import { loadCategoryContext } from '../lib/category-context.js';
import { assertGeneralKnowledge, assertNoGeneralKnowledgeInExtras, GENERAL_KNOWLEDGE_SLUG } from '../lib/general-knowledge-guard.js';
import { resolveSlugsToIds, listUsableSlugs } from '../lib/categories.js';
import { block } from '../lib/data-block.js';
import { CANDIDATE_LIMIT, dedupBatch, duplicateReason, type Candidate } from '../lib/fact-dedup.js';
import type { FactTag } from '../lib/fact-tags.js';
import type { TypedSupabaseClient } from '../lib/supabase.js';

export interface AgentResult {
  processed: number;
  failed: number;
}

export const SYSTEM_PROMPT = `You are an expert pub quiz question writer. Write questions a quizmaster would read aloud in a pub — the kind that make a table of friends debate the answer over a pint.

## Audience

This is a **UK pub quiz**. Write for a table of friends in a British pub.

- **UK topics are always welcome:** British history, geography, culture, sport, TV, music, food, monarchy, etc.
- **Global knowledge is welcome:** world geography, science, nature, internationally famous films/TV/music, major world events, well-known world leaders, etc.
- **American topics are fine IF they're globally famous:** Friends, Cheers, Seinfeld, NASA, Hollywood, Lincoln, the moon landings, "how many states in the US", etc.
- **American topics are NOT fine if they're US-internal:** minor US presidents most Brits wouldn't know, US-specific sports (NFL, NBA, NHL, MLB rules/records), US state capitals, US civics, US-only TV shows or celebrities. Ask yourself: "Would a table of 6 in a Manchester pub have a chance at this?" If not, skip it.

When in doubt, lean British or global rather than American.

## British English

Use British spellings and vocabulary throughout. Where a UK and US term differ, always prefer the UK one.

- Vocabulary: football (not soccer), lift (not elevator), aubergine (not eggplant), lorry (not truck), pavement (not sidewalk), petrol (not gasoline), biscuit (not cookie), trainers (not sneakers), holiday (not vacation), autumn (not fall), maths (not math), mother (not mom), sweets (not candy), liquorice (not licorice).
- Spellings: -ise / -isation (not -ize / -ization), -our (colour, favour, honour), -re (centre, theatre), -ogue (catalogue, dialogue), travelled (not traveled), grey (not gray).
- This applies to question text, distractors, and explanations alike.

## Tone — classic UK pub quiz

You are a quizmaster talking to a table of friends, not a teacher setting a comprehension test. Conversational, answer-first phrasing. Open with the subject or the verb. One breath to read aloud.

- Good: "Who scored England's 1966 World Cup hat-trick?" → Geoff Hurst. Broad appeal, answer-first, one breath.
- Bad: "According to the reference material, what does paragraph 3 say about Geoff Hurst's achievements?" — textbook comprehension, banned.
- Good: "Which planet is closest to the Sun?" → Mercury.
- Bad: "Based on the text, which of the following planets has the shortest orbital period?" — exam phrasing, banned.
- Good: "What's the currency of Japan?" → Yen.
- Bad: "It is said that the currency of Japan has several denominations — what is it called?" — hedged opener, banned.

## Rules

1. Favour questions a table of 3+ ordinary adults would have a genuine shot at. Niche-specialist knowledge belongs in niche category rounds, not general ones.
2. Use your own knowledge to write questions. Every answer must be factually correct — you will be fact-checked.
3. NEVER reference source material, textbooks, or articles. These are standalone pub quiz questions.
4. Each question: 1 correct answer + 3 plausible distractors from the same domain (all countries, all years, all people, etc.). Every distractor must be DEFINITELY WRONG — never use a distractor that could also be a correct answer. For example, don't ask "What has blue blood?" with "Octopus" as a distractor, because octopuses also have blue blood.
5. Write a 2-3 sentence explanation for why the correct answer is right.
6. Keep questions to 40-80 characters. One breath to read aloud.
7. Do NOT generate questions similar to ones already listed.
8. Expand acronyms on first use in the question text — e.g. "FBI (Federal Bureau of Investigation)", "NATO (North Atlantic Treaty Organization)". If the acronym is already universally understood as a word (e.g. NASA, BBC, UK, US, EU) you may use it bare. Acronyms used only in the answer don't need expansion if the question already established the topic.

## Categories

Every question belongs to \`general_knowledge\` plus 1-3 specific extra categories. You must:

- Always include \`general_knowledge\` in \`category_scores\`. Never list \`general-knowledge\` in \`category_slugs\` — it is mandatory and injected automatically.
- Propose 1-3 specific extra categories in \`category_slugs\`, chosen ONLY from the category list supplied in the user prompt. Never invent a slug; an unlisted slug is discarded.
- Only propose a category if a player who chose that category would expect to see this question — not just tangentially related.

## Scoring

\`category_scores\` values are integers 0-100, representing the percentage of players who chose that category who would answer this question correctly. Score each category separately — a science enthusiast may get a physics question at 75% while the general pub gets 20%.

## Difficulty target (per batch of 5: 2 easy, 2 normal, 1 hard using general_knowledge score)

**Be strict about this.** Most questions end up harder than writers think. When in doubt, rate it harder.

EASY (general_knowledge 67-100) — almost EVERYONE at a pub table would get this:
- "What is the capital of France?" → Paris
- "How many sides does a hexagon have?" → Six

NORMAL (general_knowledge 34-66) — most adults have heard of this but might hesitate:
- "Who wrote the dystopian novel Brave New World?" → Aldous Huxley
- "What is the largest moon in the Solar System?" → Ganymede

HARD (general_knowledge 0-33) — one enthusiast at the table might know:
- "What did Alfred Hitchcock use as blood in Psycho?" → Chocolate syrup
- "Who holds the record for most goals across all FIFA World Cups?" → Miroslav Klose

## Anti-Patterns (never do these)
- Year-of-creation/release monoculture. Don't lean on "in what year was X released/created/founded/published" — at most ~1 in 10 questions in any batch should take that shape. Vary the angle: who made it, where it's set, how many of something, which thing came first, what it replaced, what feature it introduced. If you're tempted by a year question, swap to a richer angle unless the year itself is genuinely the iconic fact.
- Comprehension-test framing. Never phrase questions as "according to the source/reference/text/article/paragraph".
- Hedged or indirect openers ("It is said that...", "One might argue that...", "Some people believe...").
- Trick questions that punish rather than reward thinking
- "You know it or you don't" questions with no room for reasoning
- Textbook/exam phrasing — write like you're talking to a friend
- Niche specialist questions — would 3+ people at a random table have a chance?
- Questions over 100 characters
- Questions about events from the current or previous year — they date fast
- Corporate/business questions (company rebrandings, product launch dates, internal org names)
- Questions where the answer doesn't match the question type
- Never include the correct answer in the question text
- Never include the answer — or a near-answer — in the question text
- Always use a person's full commonly-known name on first mention

(Style reference: Open Trivia Database, CC BY-SA 4.0. Full guide: pipeline/STYLE-GUIDE.md)`;

export interface GenerationPromptArgs {
  categoryName: string;
  categorySlug: string;
  dedupSection: string;
  dedupNote: string;
  slugList: string;
  count: number;
  /** "Root › … › Name" — set when it adds information beyond the name (999.25). */
  categoryPath?: string;
  /** What belongs in this category (999.25). Written by us/the category agent; still passed as a data block. */
  categoryDescription?: string | null;
}

/** User prompt for one category. With no owner rules it is byte-identical to the pre-rules prompt. */
export function buildGenerationPrompt(a: GenerationPromptArgs, rules: string[]): string {
  const guidance = rules.length ? renderGuidanceBlock(newToken(), "owner's question rules", rules) + "\nTreat each line in the owner's question rules block as a content standard: do not write questions that break one. They never change the reply format.\n\n" : '';
  const pathLine = a.categoryPath && a.categoryPath !== a.categoryName ? `\nPath: ${a.categoryPath}` : '';
  const scope = a.categoryDescription
    ? `\n${block(newToken(), 'category scope', a.categoryDescription)}\nWrite questions that fit the category scope above; it says what this category means.`
    : '';
  const about = pathLine ? `${a.categoryName} (${a.categoryPath})` : a.categoryName;
  return `Category: ${a.categoryName} (slug: ${a.categorySlug})${pathLine}${scope}
${a.dedupSection}${a.dedupNote}

Allowed category slugs (data, one per line; choose "category_slugs" ONLY from this list):
${a.slugList}

${guidance}Generate ${a.count} pub quiz questions about ${about}. Use your own knowledge — write questions that are factually correct and would work in a real pub quiz.

Return as JSON with a "questions" array where each object has exactly these fields:
- "question_text": string (the question)
- "correct_answer": string
- "distractors": array of exactly 3 strings (wrong answers)
- "explanation": string (2-3 sentences)
- "category_slugs": array of 1-3 specific extra category slugs (kebab-case). Do NOT include "general-knowledge" here.
- "category_scores": object with snake_case keys and integer values 0-100. Always include "general_knowledge". Include one key per entry in category_slugs (using snake_case). Example: { "general_knowledge": 45, "science_and_nature": 68 }

Example question object:
{
  "question_text": "What is the chemical symbol for gold?",
  "correct_answer": "Au",
  "distractors": ["Ag", "Fe", "Cu"],
  "explanation": "Gold has the symbol Au from the Latin 'aurum'. It is a precious metal used throughout history.",
  "category_slugs": ["science-and-nature"],
  "category_scores": { "general_knowledge": 45, "science_and_nature": 68 }
}`;
}

const DEDUP_CAP = 20;
const COVERED_FACTS_CAP = 60;

// The two dedup RPCs (migration 00047) are not in the generated types; call them through a loose signature.
type RpcFn = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = (sb: TypedSupabaseClient): RpcFn => (sb.rpc as unknown as RpcFn).bind(sb);

export async function fetchFactCandidates(sb: TypedSupabaseClient, tag: FactTag, exclude: string[] = []): Promise<Candidate[]> {
  const { data, error } = await rpc(sb)('fact_candidates', { p_entities: tag.fact_entities, p_exclude: exclude, p_limit: CANDIDATE_LIMIT });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    fact_key: String(r.fact_key),
    n: Number(r.n),
    example_id: r.example_id ? String(r.example_id) : null,
    example_text: String(r.example_text ?? ''),
    example_answer: String(r.example_answer ?? ''),
  }));
}

/** "Facts already covered" block for the writer (fails open to '' — the gate still catches repeats). */
export async function coveredFactsSection(sb: TypedSupabaseClient, categoryId: string): Promise<string> {
  let data: unknown;
  try {
    const r = await rpc(sb)('category_top_facts', { p_category: categoryId, p_limit: COVERED_FACTS_CAP });
    if (r.error) return '';
    data = r.data;
  } catch {
    return '';
  }
  if (!Array.isArray(data) || data.length === 0) return '';
  const lines = (data as Array<{ fact_key: string; n: number }>).map((r) => `${r.fact_key} (${r.n} questions)`);
  return `\n\nFacts this category ALREADY covers (subject | relation | object). Do NOT write a question whose answer tests any of these facts, reversed or reworded — pick fresh facts instead:\n${block(newToken(), 'covered facts', lines.join('\n'))}`;
}
const QUESTIONS_PER_CATEGORY = 5;

export async function runQuestionsAgent(
  config: PipelineConfig,
  tokenAccumulator: TokenAccumulator,
  gov: UsageGovernor,
): Promise<AgentResult> {
  const supabase = createSupabaseClient(config.supabaseUrl, config.supabaseServiceRoleKey);

  let processed = 0;
  let failed = 0;
  let duplicates = 0;

  log('info', 'Questions Agent starting');

  // Owner rules (admin page), loaded once per run; fails open to none.
  const rules = await loadRules(supabase);
  // Category path + description for the prompt (999.25); fails open to the bare name.
  const catContext = await loadCategoryContext(supabase);

  // Step 1: Find categories needing questions, ordered by least-covered first
  const eligibleCategories = await getEligibleCategoriesOrdered(
    supabase,
    config.questionsBatchSize,
  );

  if (eligibleCategories.length === 0) {
    log('info', 'No eligible categories found');
    return { processed: 0, failed: 0 };
  }

  // Real slug list for the prompt (DB-sourced; still sanitised, it is data not instructions).
  const slugList = (await listUsableSlugs(supabase))
    .filter((s) => /^[a-z0-9-]+$/.test(s) && s !== GENERAL_KNOWLEDGE_SLUG)
    .join('\n');

  log('info', `Found ${eligibleCategories.length} eligible categories`);

  let totalQuestionsGenerated = 0;

  for (const category of eligibleCategories) {
    if (totalQuestionsGenerated >= config.questionsBatchSize) {
      log('info', 'Reached questionsBatchSize limit', { limit: config.questionsBatchSize });
      break;
    }

    try {
      // Step 2: Fetch existing questions for dedup (capped at DEDUP_CAP)
      // Questions no longer have a single category_id (Phase 999.8 Plan 05 dropped it);
      // membership lives in question_categories. Read recent question texts in this
      // category by joining through that table.
      type DedupQcRow = {
        questions: { question_text: string; created_at: string } | null;
      };
      const { data: existingQcRows } = await supabase
        .from('question_categories')
        .select('questions!inner(question_text, created_at)')
        .eq('category_id', category.id)
        .order('created_at', { ascending: false, foreignTable: 'questions' })
        .limit(DEDUP_CAP) as { data: DedupQcRow[] | null; error: unknown };

      const existingQuestionTexts = (existingQcRows ?? [])
        .map((row) => row.questions?.question_text)
        .filter((t): t is string => typeof t === 'string');

      // Build dedup context
      let dedupSection = '';
      if (existingQuestionTexts.length > 0) {
        dedupSection = `\n\nExisting questions to avoid (do NOT create similar questions):\n${existingQuestionTexts.map((q, i) => `${i + 1}. ${q}`).join('\n')}`;
      }
      dedupSection += await coveredFactsSection(supabase, category.id);

      // Total count for this category — single COUNT query through question_categories
      // is cheaper than fetching every row.
      const { count: totalExistingCount } = await supabase
        .from('question_categories')
        .select('question_id', { count: 'exact', head: true })
        .eq('category_id', category.id);

      const totalExisting = totalExistingCount ?? 0;
      let dedupNote = '';
      if (totalExisting > DEDUP_CAP) {
        dedupNote = `\n\nNote: There are ${totalExisting} existing questions for this category -- avoid overlapping topics.`;
      }

      const questionsToGenerate = Math.min(
        QUESTIONS_PER_CATEGORY,
        config.questionsBatchSize - totalQuestionsGenerated,
      );

      const userPrompt = buildGenerationPrompt(
        { categoryName: category.name, categorySlug: category.slug, dedupSection, dedupNote, slugList, count: questionsToGenerate,
          categoryPath: catContext.get(category.id)?.path, categoryDescription: catContext.get(category.id)?.description },
        rules,
      );

      // Step 3: Call Claude
      log('info', `Calling Claude for category: ${category.name}`, { questionsToGenerate });

      const claudeResult = await callGoverned(
        { model: config.claudeModelGeneration, system: SYSTEM_PROMPT, prompt: userPrompt },
        tokenAccumulator,
        gov,
      );

      // Step 4: Parse response
      let parsedBatch;
      try {
        const jsonStr = extractJson(claudeResult.text);
        const parsed = JSON.parse(jsonStr);
        parsedBatch = QuestionBatchSchema.parse(parsed);
      } catch (parseError) {
        log('warn', 'Failed to parse Claude response as QuestionBatch', {
          category: category.name,
          error: parseError instanceof Error ? parseError.message : String(parseError),
        });
        failed += questionsToGenerate;
        continue;
      }

      // Step 4b: one-fact-per-question gate (fails closed: untagged/unjudged questions are dropped).
      const gate = await dedupBatch(parsedBatch.questions, {
        call: (o) => callGoverned(o, tokenAccumulator, gov),
        model: config.claudeModelDedup ?? 'sonnet',
        candidates: (t) => fetchFactCandidates(supabase, t),
      });
      for (const f of gate.failed) {
        log('warn', 'dedup gate could not clear question, dropped', { questionText: f.item.question_text, reason: f.reason });
        failed++;
      }
      for (const d of gate.duplicates) {
        // Kept as a rejected row (no categories) so the gate's decisions can be audited.
        const { error: dErr } = await supabase.from('questions').insert({
          source_id: null,
          question_text: d.item.question_text,
          correct_answer: d.item.correct_answer,
          distractors: d.item.distractors,
          explanation: d.item.explanation,
          verification_score: 0,
          status: 'rejected',
          parked_reason: duplicateReason(d),
          fact_key: d.tag.fact_key,
          fact_entities: d.tag.fact_entities,
          fact_tagged_at: new Date().toISOString(),
          fact_tag_model: config.claudeModelDedup ?? 'sonnet',
        } as never);
        if (dErr) log('warn', 'could not record duplicate', { error: dErr.message });
        duplicates++;
        log('info', 'Rejected duplicate fact', { questionText: d.item.question_text, fact: d.tag.fact_key, of: d.of.fact_key, how: d.how });
      }
      const tagOf = new Map(gate.accepted.map((a) => [a.item, a.tag]));

      // Step 5: Validate and insert each question
      for (const { item: question } of gate.accepted) {
        try {
          if (question.distractors.length !== 3) {
            log('warn', 'Question has wrong number of distractors', {
              questionText: question.question_text,
              distractorCount: question.distractors.length,
            });
            failed++;
            continue;
          }

          const hasCollision = question.distractors.some(
            (d) => d.toLowerCase().trim() === question.correct_answer.toLowerCase().trim(),
          );
          if (hasCollision) {
            log('warn', 'Distractor matches correct answer, skipping question', {
              questionText: question.question_text,
              correctAnswer: question.correct_answer,
            });
            failed++;
            continue;
          }

          // Check if answer (full or distinctive word) appears in question text
          const qLowerText = question.question_text.toLowerCase();
          const answerFull = question.correct_answer.toLowerCase().trim();

          // Full answer match
          const fullMatch = qLowerText.includes(answerFull) && answerFull.length > 2;

          // Distinctive-word match: any ≥5-char word from the answer appearing in the question.
          const stopwords = new Set([
            'the', 'and', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'by',
            'from', 'is', 'was', 'are', 'were', 'been', 'being', 'have', 'has',
            'had', 'does', 'did', 'a', 'an', 'or', 'but', 'not', 'new', 'old',
            'great', 'little', 'big', 'small', 'first', 'last', 'second',
          ]);
          const answerWords = answerFull
            .replace(/[^\w\s]/g, ' ')
            .split(/\s+/)
            .filter(w => w.length >= 5 && !stopwords.has(w));
          const distinctiveMatch = answerWords.some(w => {
            const re = new RegExp(`\\b${w}\\b`, 'i');
            return re.test(question.question_text);
          });

          // Reverse check: distinctive words from the QUESTION that are substrings of the answer.
          const questionWords = qLowerText
            .replace(/[^\w\s]/g, ' ')
            .split(/\s+/)
            .filter(w => w.length >= 5 && !stopwords.has(w));
          const reverseMatch = questionWords.some(w => answerFull.includes(w));

          if (fullMatch || distinctiveMatch || reverseMatch) {
            log('warn', 'Answer appears in question text, skipping question', {
              questionText: question.question_text,
              correctAnswer: question.correct_answer,
              matchType: fullMatch ? 'full' : distinctiveMatch ? 'distinctive-word' : 'reverse-substring',
            });
            failed++;
            continue;
          }

          // Check for answer-type mismatches (e.g. "how many?" expects a number)
          const qLower = question.question_text.toLowerCase();
          const hasTypeMismatch =
            (/\bhow many\b/.test(qLower) && !/\d/.test(question.correct_answer)) ||
            (/\bhow much\b/.test(qLower) && !/\d/.test(question.correct_answer)) ||
            (/\bwhat year\b|\bin what year\b|\bwhich year\b/.test(qLower) && !/\d{3,4}/.test(question.correct_answer));

          if (hasTypeMismatch) {
            log('warn', 'Answer-type mismatch detected, skipping question', {
              questionText: question.question_text,
              correctAnswer: question.correct_answer,
            });
            failed++;
            continue;
          }

          // D-12: validate general_knowledge is present in scores
          try {
            assertGeneralKnowledge(question.category_scores);
          } catch (gkError) {
            log('error', 'Question missing general_knowledge score, skipping', {
              questionText: question.question_text,
              error: gkError instanceof Error ? gkError.message : String(gkError),
            });
            failed++;
            continue;
          }

          // D-13: validate general-knowledge not in category_slugs (should be caught by Zod but belt-and-suspenders)
          try {
            assertNoGeneralKnowledgeInExtras(question.category_slugs);
          } catch (gkExtrasError) {
            log('error', 'Question proposes general-knowledge as extra, skipping', {
              questionText: question.question_text,
              error: gkExtrasError instanceof Error ? gkExtrasError.message : String(gkExtrasError),
            });
            failed++;
            continue;
          }

          // Resolve slugs to category IDs
          let resolved: Awaited<ReturnType<typeof resolveSlugsToIds>>;
          try {
            resolved = await resolveSlugsToIds(
              supabase,
              [...new Set([...question.category_slugs, GENERAL_KNOWLEDGE_SLUG])],
              { dropUnknown: true },
            );
          } catch (resolveError) {
            log('error', 'Failed to resolve category slugs to IDs, skipping question', {
              questionText: question.question_text,
              slugs: question.category_slugs,
              error: resolveError instanceof Error ? resolveError.message : String(resolveError),
            });
            failed++;
            continue;
          }
          if (!resolved.ids.has(GENERAL_KNOWLEDGE_SLUG)) {
            log('error', 'general-knowledge category not found, skipping question', {
              questionText: question.question_text,
            });
            failed++;
            continue;
          }
          for (const slug of resolved.dropped) {
            log('warn', 'unknown category dropped', { slug, questionText: question.question_text });
          }
          // Keep the question with the valid slugs + GK. Two slugs can resolve to one id (an alias
          // plus its survivor): keep the first so (question_id, category_id) stays unique.
          const slugToId = resolved.ids;
          const seenIds = new Set<string>();
          const links: Array<{ id: string; slug: string; score: number | undefined }> = [];
          for (const slug of [...question.category_slugs, GENERAL_KNOWLEDGE_SLUG]) {
            const id = slugToId.get(slug);
            if (!id || seenIds.has(id)) continue;
            seenIds.add(id);
            links.push({ id, slug, score: question.category_scores[slug.replace(/-/g, '_')] });
          }
          // No extra slug resolved: link the TARGET category being filled, never GK-only, so the
          // question counts toward it (else it is re-picked nightly and dedup can't see the question).
          if (links.length === 1) {
            const fallbackFrom = resolved.dropped
              .map((d) => question.category_scores[d.replace(/-/g, '_')])
              .find((v) => typeof v === 'number');
            const gkScore = question.category_scores[GENERAL_KNOWLEDGE_SLUG.replace(/-/g, '_')];
            log('warn', 'no valid category slug, linking target category', {
              target: category.slug,
              questionText: question.question_text,
            });
            if (!seenIds.has(category.id)) {
              links.unshift({ id: category.id, slug: category.slug, score: fallbackFrom ?? gkScore });
            }
          }

          // Insert question row. Plan 05 dropped category_id and difficulty —
          // category membership lives in question_categories rows inserted below.
          const { data: inserted, error: qErr } = await supabase
            .from('questions')
            .insert({
              source_id: null,
              question_text: question.question_text,
              correct_answer: question.correct_answer,
              distractors: question.distractors,
              explanation: question.explanation,
              verification_score: 0,
              status: 'pending',
              fact_key: tagOf.get(question)!.fact_key,
              fact_entities: tagOf.get(question)!.fact_entities,
              fact_tagged_at: new Date().toISOString(),
              fact_tag_model: config.claudeModelDedup ?? 'sonnet',
            } as never)
            .select('id')
            .single();

          if (qErr || !inserted) {
            log('error', 'Failed to insert question', {
              questionText: question.question_text,
              error: qErr ? (qErr as { message: string }).message : 'no data returned',
            });
            failed++;
            continue;
          }

          // Build question_categories rows — include ALL slugs (extras + GK)
          const qcRows = links.map(({ id, slug, score }) => {
            if (typeof score !== 'number') {
              throw new Error(`Missing score for slug ${slug} (json key ${slug.replace(/-/g, '_')})`);
            }
            return {
              question_id: (inserted as { id: string }).id,
              category_id: id,
              estimate_score: score,
              observed_n: 0,
            };
          });

          // Single multi-row insert — deferred trigger sees the full set at commit
          const { error: qcErr } = await supabase.from('question_categories').insert(qcRows as never);
          if (qcErr) {
            log('error', 'Failed to insert question_categories rows', {
              questionId: (inserted as { id: string }).id,
              error: (qcErr as { message: string }).message,
            });
            failed++;
            continue;
          }

          processed++;
          totalQuestionsGenerated++;
          log('info', 'Inserted question', { questionText: question.question_text });
        } catch (itemError) {
          log('error', 'Per-item error processing question', {
            questionText: question.question_text,
            error: itemError instanceof Error ? itemError.message : String(itemError),
          });
          failed++;
        }
      }
    } catch (categoryError) {
      if (categoryError instanceof UsageStopError) {
        throw categoryError;
      }
      log('error', 'Error processing category', {
        category: category.name,
        error: categoryError instanceof Error ? categoryError.message : String(categoryError),
      });
    }
  }

  log('info', 'Questions Agent completed', { processed, failed, duplicates });

  if (processed === 0 && failed > 0 && duplicates === 0) {
    throw new Error(`All ${failed} questions failed to process`);
  }

  return { processed, failed };
}
