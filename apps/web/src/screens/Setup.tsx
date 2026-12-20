import { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Heart, Play, GraduationCap, Square, CheckSquare, Shuffle, Smile, Flame, Skull,
  Dice1, Dice3, Dice5, Dice6, ChevronRight, ChevronLeft, type LucideIcon,
} from 'lucide-react';
import { CATEGORY_OPTIONS, QUESTION_COUNTS, isValidCategory, isValidCount } from '@/config/categories';
import { UI_DIFFICULTIES, type UiDifficulty } from '@/lib/difficulty';
import {
  fetchRandomQuestions, countAvailableQuestions, fetchCountsByRootCategory, fetchCategoryChildren,
  fetchCategoryTrail, countSeenInCategory, withCategoryTrails, type CategoryCounts, type CategoryChild,
} from '@/lib/questions';
import { totalPlayed, clearAll as clearSeenMemory } from '@/lib/seen-store';
import { fetchHeadToHeadQuestions, readNames, writeNames, cleanNames, readMode, writeMode, type Mode } from '@/lib/h2h';
import { Input } from '@/components/ui/input';
import {
  initialPicker, toggle, selectAll, drillInto, back, quizSlugs, currentParent, isAll,
  difficultyLocked, effectiveDifficulty, describe, SUBCAT_MIN_QUESTIONS, type PickerState,
} from '@/lib/picker';
import type { QuestionCount } from '@/config/categories';

const ROOT_OPTIONS = CATEGORY_OPTIONS.filter((c) => c.slug !== 'general');

const DEFAULT_DIFFICULTY: UiDifficulty = 'Mixed';
const DEFAULT_COUNT: QuestionCount = 10;

/** Read the question count for one root slug at the current UI difficulty. */
function countForSlug(counts: CategoryCounts | null, slug: string, diff: UiDifficulty): number | null {
  if (!counts) return null;
  const bucket = counts[slug];
  if (!bucket) return 0;
  if (diff === 'Mixed') return bucket.total;
  const key = diff === 'Easy' ? 'easy' : diff === 'Medium' ? 'normal' : 'hard';
  return bucket[key];
}

/** One pickable item at the current level. */
type Item = { slug: string; name: string; icon: LucideIcon | null; count: number | null; hasChildren: boolean };

/** Display names use '&' instead of ' and ' (Jamie 2026-12-18) — display only, DB names unchanged. */
const ampersand = (name: string) => name.replace(/ and /gi, ' & ');

const pillBase = 'inline-flex items-center rounded-lg border-2 text-base font-medium transition-colors';
const pillOn = 'border-neutral-900 bg-neutral-900 text-white';
const pillOff = 'border-neutral-300 bg-white text-neutral-700 hover:border-neutral-400';

export function Setup() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const [picker, setPicker] = useState<PickerState>(initialPicker);
  const [children, setChildren] = useState<CategoryChild[] | null>(null);
  const [difficulty, setDifficulty] = useState<UiDifficulty>(DEFAULT_DIFFICULTY);
  const [count, setCount] = useState<QuestionCount>(DEFAULT_COUNT);
  const [mode, setModeState] = useState<Mode>(() => readMode());
  const [names, setNamesState] = useState<[string, string]>(() => readNames());
  const setMode = (m: Mode) => { setModeState(m); writeMode(m); };
  const setName = (i: 0 | 1, v: string) => setNamesState((n) => { const next: [string, string] = i === 0 ? [v, n[1]] : [n[0], v]; writeNames(next); return next; });
  const h2h = mode === 'h2h';
  /** Head-to-head needs a question per team per round. */
  const need = h2h ? count * 2 : count;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [memoryVersion, setMemoryVersion] = useState(0);
  const [playedAll, setPlayedAll] = useState(() => totalPlayed());
  const [playedHere, setPlayedHere] = useState<number | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [availableUnseen, setAvailableUnseen] = useState<number | null>(null);
  const [availableTotal, setAvailableTotal] = useState<number | null>(null);
  const [catCounts, setCatCounts] = useState<CategoryCounts | null>(null);

  const parent = currentParent(picker);
  const catCardRef = useRef<HTMLDivElement>(null);
  const levelKey = picker.path.map((c) => c.slug).join('/');
  const firstLevel = useRef(true);

  // On drill/back, bring the top of the categories card into view if it has scrolled off-screen.
  useEffect(() => {
    if (firstLevel.current) { firstLevel.current = false; return; }
    const el = catCardRef.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView?.({ block: 'start' });
  }, [levelKey]);
  const locked = difficultyLocked(picker);
  const quizDifficulty = effectiveDifficulty(picker, difficulty);

  // Items shown at the current level: the roots (with icons) or one parent's children (no icons).
  const items: Item[] = useMemo(() => {
    if (!parent) {
      return ROOT_OPTIONS.map((c) => ({
        slug: c.slug, name: c.label, icon: c.icon, count: countForSlug(catCounts, c.slug, difficulty), hasChildren: true,
      }));
    }
    return (children ?? [])
      .filter((c) => c.question_count >= SUBCAT_MIN_QUESTIONS)
      .map((c) => ({ slug: c.slug, name: ampersand(c.name), icon: null, count: c.question_count, hasChildren: c.has_children }));
  }, [parent, children, catCounts, difficulty]);

  const nameOf = (slug: string) => items.find((i) => i.slug === slug)?.name ?? slug;
  const slugs = quizSlugs(picker);

  // Query params: ?cat= (root slugs, or sub slugs sharing ONE parent), ?diff=, ?n=.
  useEffect(() => {
    let cancelled = false;
    const catParam = searchParams.get('cat');
    if (catParam) {
      const wanted = catParam.split(',').map((s) => s.trim()).filter((s) => s && s !== 'general');
      if (wanted.length > 0 && wanted.every(isValidCategory)) {
        setPicker({ path: [], picked: new Set(wanted.length === ROOT_OPTIONS.length ? [] : wanted) });
      } else if (wanted.length > 0) {
        Promise.all(wanted.map(fetchCategoryTrail))
          .then((trails) => {
            if (cancelled) return;
            const parents = new Set(trails.map((t) => t[t.length - 1]?.parent_slug ?? null));
            const ok = trails.every((t) => t.length >= 2) && parents.size === 1;
            if (!ok) return; // unknown, mixed levels or mixed parents → stay on All
            const path = trails[0]!.slice(0, -1).map((r) => ({ slug: r.slug, name: ampersand(r.name) }));
            setPicker({ path, picked: new Set(wanted) });
          })
          .catch(() => {});
      }
    }

    const diffParam = searchParams.get('diff');
    if (diffParam && (UI_DIFFICULTIES as readonly string[]).includes(diffParam)) {
      setDifficulty(diffParam as UiDifficulty);
    }

    const nParam = searchParams.get('n');
    if (nParam) {
      const parsed = parseInt(nParam, 10);
      if (!isNaN(parsed) && isValidCount(parsed)) {
        setCount(parsed);
      }
    }
    return () => { cancelled = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Root counts once on mount. One RPC call; totals derived locally.
  useEffect(() => {
    let cancelled = false;
    fetchCountsByRootCategory()
      .then((c) => { if (!cancelled) setCatCounts(c); })
      .catch(() => { if (!cancelled) setCatCounts(null); });
    return () => { cancelled = true; };
  }, []);

  // Children of the current parent whenever the level changes.
  const parentSlug = parent?.slug ?? null;
  useEffect(() => {
    if (!parentSlug) { setChildren(null); return; }
    let cancelled = false;
    setChildren(null);
    fetchCategoryChildren(parentSlug)
      .then((c) => { if (!cancelled) setChildren(c); })
      .catch(() => { if (!cancelled) setChildren([]); });
    return () => { cancelled = true; };
  }, [parentSlug]);

  // "Played" count for this level: everything at the top, the parent's subtree inside a level.
  useEffect(() => {
    setPlayedAll(totalPlayed());
    if (!parentSlug) { setPlayedHere(null); return; }
    let cancelled = false;
    setPlayedHere(null);
    countSeenInCategory(parentSlug)
      .then((n) => { if (!cancelled) setPlayedHere(n); })
      .catch(() => { if (!cancelled) setPlayedHere(null); });
    return () => { cancelled = true; };
  }, [parentSlug, memoryVersion]);

  // Total for the whole level ("All" row): every question under this level at the quiz difficulty.
  const [levelTotal, setLevelTotal] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    setLevelTotal(null);
    countAvailableQuestions(quizDifficulty, [parentSlug ?? 'general'], false)
      .then((n) => { if (!cancelled) setLevelTotal(n); })
      .catch(() => { if (!cancelled) setLevelTotal(null); });
    return () => { cancelled = true; };
  }, [quizDifficulty, parentSlug]);

  // Recount available questions whenever the quiz choices change.
  const slugKey = slugs.join(',');
  useEffect(() => {
    let cancelled = false;
    const s = slugKey.split(',');
    Promise.all([
      countAvailableQuestions(quizDifficulty, s, true),
      countAvailableQuestions(quizDifficulty, s, false),
    ])
      .then(([unseen, total]) => {
        if (cancelled) return;
        setAvailableUnseen(unseen);
        setAvailableTotal(total);
      })
      .catch(() => {
        if (cancelled) return;
        setAvailableUnseen(null);
        setAvailableTotal(null);
      });
    return () => { cancelled = true; };
  }, [quizDifficulty, slugKey, memoryVersion]);

  const onPlay = async () => {
    setLoading(true);
    setError(null);
    try {
      if (h2h) {
        const set = await fetchHeadToHeadQuestions(quizDifficulty, slugs, count);
        navigate('/h2h', { state: { names: cleanNames(names), rounds: set.rounds, reserves: set.reserves, startedAt: Date.now() } });
        return;
      }
      const questions = await withCategoryTrails(await fetchRandomQuestions(quizDifficulty, slugs, count));
      // Use the actual number of questions returned as the authoritative count
      // so End screens and progress show the real denominator, not the request.
      const actualCount = questions.length;
      navigate('/play', {
        state: {
          questions,
          config: { category: slugs.join(','), difficulty: quizDifficulty, count: actualCount },
          startedAt: Date.now(),
        },
      });
    } catch (err) {
      setError((err as Error).message ?? 'Failed to load questions');
    } finally {
      setLoading(false);
    }
  };

  const onClearAll = () => {
    clearSeenMemory();
    setConfirmClear(false);
    setMemoryVersion((v) => v + 1);
  };

  // Derive pool-size warning message for the current filter choices.
  let poolWarning: string | null = null;
  if (availableTotal !== null && availableUnseen !== null) {
    if (availableTotal === 0) {
      poolWarning = 'No questions match these filters yet. Try another category or difficulty.';
    } else if (availableTotal < need) {
      poolWarning = h2h
        ? `Only ${availableTotal} question${availableTotal === 1 ? '' : 's'} match these filters — head-to-head needs ${need}, so the game will be shorter.`
        : `Only ${availableTotal} question${availableTotal === 1 ? '' : 's'} match these filters — the quiz will be shorter.`;
    } else if (availableUnseen < need) {
      poolWarning = `Only ${availableUnseen} unseen question${availableUnseen === 1 ? '' : 's'} left — some may repeat.`;
    }
  }

  const playDisabled = loading || (availableTotal !== null && availableTotal === 0);
  const all = isAll(picker);
  const childrenLoading = !!parent && children === null;

  return (
    <div className="mx-auto max-w-lg px-4 pt-8 pb-36">
      <h1 className="mb-2 text-3xl font-bold tracking-tight flex items-center gap-2">
        <GraduationCap className="h-8 w-8" />
        Pub Quiz
      </h1>
      <p className="mb-6 text-base text-neutral-600">
        I'm making a quiz website and app! Please play as much as you can and give feedback. Jamie <Heart className="inline h-4 w-4 text-red-500 fill-red-500" />
      </p>

      {error && (
        <p className="mb-4 text-base text-red-800">{error}</p>
      )}

      {poolWarning && (
        <p className="mb-4 text-base text-amber-700">{poolWarning}</p>
      )}

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Mode</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Mode">
            {([['solo', 'Solo'], ['h2h', 'Head-to-head']] as const).map(([m, label]) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
                className={`${pillBase} px-4 py-2.5 ${mode === m ? pillOn : pillOff}`}>
                {label}
              </button>
            ))}
          </div>
          {h2h && (
            <div className="mt-4 space-y-3">
              <p className="text-base text-neutral-600">
                Two teams, one phone. Each team gets its own questions with the same mix of categories and difficulty.
                Read the other team's question out loud and tap the answer they give. 1 point per right answer; a tie goes to sudden death.
              </p>
              <div className="flex gap-2">
                <Input aria-label="Team 1 name" value={names[0]} maxLength={20} placeholder="Team A" onChange={(e) => setName(0, e.target.value)} />
                <Input aria-label="Team 2 name" value={names[1]} maxLength={20} placeholder="Team B" onChange={(e) => setName(1, e.target.value)} />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div ref={catCardRef} className="scroll-mt-2">
      <Card className="mb-6">
        {parent ? (
          <CardHeader className="gap-2 px-4">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setPicker(back(picker))}
                className="inline-flex items-center gap-0.5 rounded-lg bg-neutral-100 px-2.5 py-1.5 text-base font-semibold text-neutral-800"
              >
                <ChevronLeft className="h-4 w-4" />
                Back
              </button>
            </div>
            <CardTitle>{picker.path.map((c) => c.name).join(' › ')}</CardTitle>
          </CardHeader>
        ) : (
          <CardHeader className="px-4">
            <CardTitle>Categories</CardTitle>
          </CardHeader>
        )}
        <CardContent className="px-3">
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setPicker(selectAll(picker))}
              className={`${pillBase} w-full gap-1.5 py-2.5 pl-3 pr-9 text-left ${all ? pillOn : pillOff}`}
            >
              {all ? <CheckSquare className="h-4 w-4 shrink-0" /> : <Square className="h-4 w-4 shrink-0" />}
              <span className="min-w-0 flex-1">{parent ? `All ${parent.name}` : 'All'}</span>
              <span className={`shrink-0 pl-1.5 inline-block min-w-[2.5ch] text-right tabular-nums text-xs ${all ? 'text-neutral-300' : 'text-neutral-500'}`}>
                {levelTotal === null ? (
                  <span className={`inline-block h-3 w-5 rounded animate-pulse ${all ? 'bg-neutral-700' : 'bg-neutral-200'}`} />
                ) : levelTotal}
              </span>
            </button>
            {childrenLoading && [0, 1, 2, 3].map((i) => (
              <span key={i} className="block h-11 w-full rounded-lg bg-neutral-100 animate-pulse" />
            ))}
            {items.map((c) => {
              const active = !all && picker.picked.has(c.slug);
              const CatIcon = c.icon;
              return (
                <div key={c.slug} className={`${pillBase} w-full ${active ? pillOn : pillOff}`}>
                  <button
                    type="button"
                    onClick={() => setPicker(toggle(picker, c.slug))}
                    className={`flex min-w-0 flex-1 items-center gap-1.5 py-2.5 pl-3 pr-1 text-left ${c.hasChildren ? '' : 'mr-8'}`}
                  >
                    {active ? <CheckSquare className="h-4 w-4 shrink-0" /> : <Square className="h-4 w-4 shrink-0" />}
                    {CatIcon && <CatIcon className="h-4 w-4 shrink-0" />}
                    <span className="min-w-0 flex-1">{c.name}</span>
                    <span className="shrink-0 pl-1.5 inline-block min-w-[2.5ch] text-right tabular-nums text-xs">
                      {c.count === null ? (
                        <span
                          className={`inline-block h-3 w-5 rounded animate-pulse ${
                            active ? 'bg-neutral-700' : 'bg-neutral-200'
                          }`}
                        />
                      ) : (
                        <span className={active ? 'text-neutral-300' : 'text-neutral-500'}>
                          {c.count}
                        </span>
                      )}
                    </span>
                  </button>
                  {c.hasChildren && (
                    <button
                      type="button"
                      onClick={() => setPicker(drillInto(picker, { slug: c.slug, name: c.name }))}
                      aria-label={`Open ${c.name}`}
                      className="flex w-8 shrink-0 items-center justify-start self-stretch"
                    >
                      <ChevronRight className="h-5 w-5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
      </div>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Difficulty</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {UI_DIFFICULTIES.map((d) => {
              const active = quizDifficulty === d;
              const disabled = locked && d !== 'Mixed';
              const Icon = d === 'Mixed' ? Shuffle : d === 'Easy' ? Smile : d === 'Medium' ? Flame : Skull;
              return (
                <button
                  type="button"
                  key={d}
                  onClick={() => setDifficulty(d)}
                  disabled={disabled}
                  role="radio"
                  aria-checked={active}
                  className={`inline-flex items-center gap-1.5 rounded-lg border-2 px-4 py-2.5 text-base font-medium transition-colors disabled:opacity-40 ${
                    active
                      ? 'border-neutral-900 bg-neutral-900 text-white'
                      : 'border-neutral-300 bg-white text-neutral-700 hover:border-neutral-400'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {d}
                </button>
              );
            })}
          </div>
          {locked && (
            <p className="mt-3 text-sm text-neutral-500">Sub-category quizzes are Mixed difficulty for now.</p>
          )}
        </CardContent>
      </Card>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>{h2h ? 'Questions per team' : 'Number of questions'}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {QUESTION_COUNTS.map((n) => {
              const active = count === n;
              const Icon = n === 5 ? Dice1 : n === 10 ? Dice3 : n === 15 ? Dice5 : Dice6;
              return (
                <button
                  type="button"
                  key={n}
                  onClick={() => setCount(n)}
                  role="radio"
                  aria-checked={active}
                  className={`inline-flex items-center gap-1.5 rounded-lg border-2 px-4 py-2.5 text-base font-medium transition-colors ${
                    active
                      ? 'border-neutral-900 bg-neutral-900 text-white'
                      : 'border-neutral-300 bg-white text-neutral-700 hover:border-neutral-400'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {n}
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <p className="mb-6 text-base text-neutral-600">
        We log which answers you pick to improve questions. No personal data.
      </p>

      {playedAll > 0 && !confirmClear && (
        <p className="mt-4 text-center text-sm text-neutral-400">
          {parent
            ? playedHere === null
              ? `… played in ${parent.name}.`
              : `${playedHere} played in ${parent.name}.`
            : `${playedAll} ${playedAll === 1 ? 'question' : 'questions'} played and hidden.`}{' '}
          <button
            onClick={() => setConfirmClear(true)}
            className="underline underline-offset-2 hover:text-neutral-600"
          >
            Clear memory.
          </button>
        </p>
      )}

      {confirmClear && (
        <div role="alertdialog" aria-label="Clear memory" className="mt-4 rounded-lg border-2 border-neutral-300 bg-white p-4 text-center">
          <p className="mb-3 text-base text-neutral-700">
            {parent
              ? `This clears all ${playedAll} played ${playedAll === 1 ? 'question' : 'questions'}, not just ${parent.name}. Clear all?`
              : `Clear all ${playedAll} played ${playedAll === 1 ? 'question' : 'questions'}?`}
          </p>
          <div className="flex justify-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmClear(false)}
              className={`${pillBase} px-4 py-2 ${pillOff}`}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onClearAll}
              className={`${pillBase} px-4 py-2 ${pillOn}`}
            >
              Clear all
            </button>
          </div>
        </div>
      )}

      <div className="app-bottom-bar fixed inset-x-0 bottom-0 z-10 border-t border-neutral-200 bg-white/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur">
        <button
          onClick={onPlay}
          disabled={playDisabled}
          className="mx-auto flex w-full max-w-lg flex-col items-center justify-center rounded-lg bg-neutral-900 px-6 py-3 text-white shadow transition-colors hover:bg-neutral-800 disabled:opacity-50 disabled:pointer-events-none"
        >
          <span className="inline-flex items-center gap-2 text-lg font-semibold">
            <Play className="h-5 w-5 fill-current" />
            {loading ? 'Loading...' : h2h ? 'Play head-to-head' : 'Play'}
          </span>
          <span className="text-sm font-normal text-neutral-300">{describe(picker, nameOf, difficulty, count)}</span>
        </button>
      </div>
    </div>
  );
}
