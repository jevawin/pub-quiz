// Head-to-head (pass and play), 2026-12-20. Spec: docs/specs/2026-12-20-head-to-head.md
import { useEffect, useReducer, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CheckCircle, XCircle, LogOut, Lock, ArrowRight, Trophy, Smartphone, Swords } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { findCategory } from '@/config/categories';
import { createActiveTimer } from '@/lib/activeTimer';
import { recordQuestionPlay } from '@/lib/plays';
import { recordView } from '@/lib/seen-store';
import { ensureSessionId } from '@/lib/auth';
import type { Pair } from '@/lib/h2h';
import {
  h2hReducer, startH2H, scores, currentQuestion, isSuddenDeath, winner, saveH2H, loadH2H, clearH2H, type H2HState,
} from '@/state/h2h';

type LocationState = { names: [string, string]; rounds: Pair[]; reserves: Pair[]; startedAt: number };

function init(loc: LocationState | undefined): H2HState | null {
  if (loc?.rounds?.length) {
    clearH2H();
    return startH2H(loc.names, loc.rounds, loc.reserves ?? [], loc.startedAt);
  }
  const saved = loadH2H();
  return saved && saved.phase !== 'finished' && saved.rounds?.length ? saved : null;
}

export function HeadToHead() {
  const location = useLocation();
  const navigate = useNavigate();
  const initial = useRef(init(location.state as LocationState | undefined));
  // Hooks need a state even when we are about to redirect; a 0-round dummy never renders.
  const [state, dispatch] = useReducer(h2hReducer, initial.current ?? startH2H(['', ''], [], [], 0));
  const timer = useRef<ReturnType<typeof createActiveTimer> | null>(null);
  const valid = initial.current !== null;

  useEffect(() => {
    if (!valid) navigate('/', { replace: true });
    // Drop router state so a refresh restores from sessionStorage instead of restarting.
    else if (location.state) navigate('/h2h', { replace: true, state: null });
    timer.current = createActiveTimer();
    return () => timer.current?.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!valid) return;
    if (state.phase === 'finished') clearH2H();
    else saveH2H(state);
  }, [state, valid]);

  // New question shown: reset the clock, mark it seen on this device.
  useEffect(() => {
    if (!valid || state.phase !== 'playing') return;
    timer.current?.reset();
    recordView(currentQuestion(state).id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.round, state.team, state.phase === 'playing']);

  if (!valid) return null;

  const [a, b] = scores(state);
  const exit = () => { clearH2H(); navigate('/', { replace: true }); };

  if (state.phase === 'finished') {
    const w = winner(state);
    const sd = state.rounds.length > state.mainRounds;
    return (
      <div className="mx-auto max-w-2xl p-4">
        <Card>
          <CardHeader className="items-center text-center">
            <Trophy className="h-12 w-12 text-amber-500" />
            <CardTitle className="text-2xl">{w === null ? "It's a draw!" : `${state.names[w]} win${state.names[w].endsWith('s') ? '' : 's'}!`}</CardTitle>
            <p className="text-3xl font-bold tabular-nums">{state.names[0]} {a} – {b} {state.names[1]}</p>
            {sd && <p className="text-base text-neutral-600">{w === null ? 'Still level after sudden death.' : 'Settled in sudden death.'}</p>}
          </CardHeader>
          <CardContent>
            <div className="flex justify-end gap-3 pb-1 text-sm font-medium text-neutral-600">
              <span className="w-20 truncate text-center">{state.names[0]}</span>
              <span className="w-20 truncate text-center">{state.names[1]}</span>
            </div>
            <ol className="mb-4 space-y-1 text-base">
              {state.rounds.map((_, r) => {
                const ans = (t: 0 | 1) => state.answers.find((x) => x.round === r && x.team === t);
                const mark = (t: 0 | 1) => (ans(t)?.isCorrect ? <CheckCircle className="inline h-4 w-4 text-green-600" /> : <XCircle className="inline h-4 w-4 text-red-600" />);
                return (
                  <li key={r} className="flex items-center justify-between border-b border-neutral-100 py-1">
                    <span className="text-neutral-500">{r < state.mainRounds ? `Round ${r + 1}` : 'Sudden death'}</span>
                    <span className="inline-flex gap-3"><span className="w-20 text-center">{mark(0)}</span><span className="w-20 text-center">{mark(1)}</span></span>
                  </li>
                );
              })}
            </ol>
            <button onClick={exit} className="w-full rounded-lg bg-neutral-900 px-4 py-3 text-base font-semibold text-white shadow hover:bg-neutral-800">
              Play again
            </button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const q = currentQuestion(state);
  const answerer = state.names[state.team];
  const reader = state.names[state.team === 0 ? 1 : 0];
  const last = state.phase === 'revealed' ? state.answers[state.answers.length - 1]! : null;
  const endsNext = state.phase === 'revealed' && h2hReducer(state, { type: 'NEXT' }).phase === 'finished';
  const cat = findCategory(q.display_root_slug ?? q.category_slug);
  const CatIcon = cat.icon;
  const catLabel = q.category_trail?.length ? q.category_trail.map((n) => n.replace(/ and /gi, ' & ')).join(' › ') : cat.label;

  const onConfirm = () => {
    const elapsedMs = timer.current?.elapsedMs() ?? 0;
    timer.current?.pause();
    dispatch({ type: 'ANSWER', elapsedMs });
  };
  const onNext = async () => {
    if (!last) return;
    try {
      const sessionId = await ensureSessionId();
      await recordQuestionPlay({
        session_id: sessionId,
        question_id: q.id,
        chosen_option: q.options[last.chosenIndex]!,
        is_correct: last.isCorrect,
        time_to_answer_ms: last.elapsedMs,
        played_at: new Date().toISOString(),
      });
    } catch { /* telemetry must never block the game */ }
    dispatch({ type: 'NEXT' });
  };

  const scoreBox = (t: 0 | 1, n: number) => (
    <div className={`flex-1 rounded-lg border-2 p-2 text-center ${state.team === t ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-200 text-neutral-700'}`}>
      <div className="truncate text-sm font-medium">{state.names[t]}</div>
      <div className="text-2xl font-bold tabular-nums">{n}</div>
    </div>
  );

  return (
    <div className="mx-auto max-w-2xl p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-base text-neutral-600">
          <Swords className="h-4 w-4" />
          {isSuddenDeath(state) ? 'Sudden death' : `Round ${state.round + 1} of ${state.mainRounds}`}
        </span>
        <button onClick={exit} className="inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-base text-neutral-600 hover:bg-neutral-100">
          <LogOut className="h-4 w-4" />
          Exit
        </button>
      </div>

      <div className="mb-3 flex gap-2" aria-label="Score">{scoreBox(0, a)}{scoreBox(1, b)}</div>

      <p className="mb-3 text-base font-medium text-neutral-800">
        {answerer}'s question — {reader}, read it out and tap their answer.
      </p>

      <Card>
        <CardHeader className="px-4">
          <p className="mb-2 text-base text-neutral-500">
            <CatIcon className="mr-1 inline h-4 w-4 align-[-2px]" />
            {catLabel}
          </p>
          <CardTitle className="text-xl leading-relaxed">{q.question_text}</CardTitle>
        </CardHeader>
        <CardContent className="px-3">
          {state.phase === 'playing' && (
            <div className="space-y-2">
              {q.options.map((opt, i) => (
                <button
                  key={i}
                  onClick={() => dispatch({ type: 'SELECT', chosenIndex: i })}
                  className={`w-full rounded-lg border p-3 text-left transition-colors ${
                    state.selectedIndex === i ? 'border-neutral-900 bg-neutral-100 font-medium ring-2 ring-neutral-900' : 'border-neutral-300 hover:border-neutral-500 hover:bg-accent'
                  }`}
                >
                  {opt}
                </button>
              ))}
              {state.selectedIndex !== null && (
                <button onClick={onConfirm} className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-neutral-900 px-4 py-3 text-base font-semibold text-white shadow hover:bg-neutral-800">
                  <Lock className="h-4 w-4" />
                  Lock in {answerer}'s answer
                </button>
              )}
            </div>
          )}

          {last && (
            <div className="space-y-4">
              <div className={`flex items-center gap-2 rounded-lg p-3 ${last.isCorrect ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>
                {last.isCorrect ? <CheckCircle className="h-5 w-5" /> : <XCircle className="h-5 w-5" />}
                <span className="font-medium">{last.isCorrect ? `Correct! +1 to ${answerer}` : 'Incorrect'}</span>
              </div>
              {!last.isCorrect && (
                <p className="text-base text-neutral-600">The correct answer was: <strong>{q.options[q.correctIndex]}</strong></p>
              )}
              <button onClick={onNext} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-green-600 px-4 py-3 text-base font-semibold text-white shadow hover:bg-green-700">
                {endsNext ? (<>See who won <ArrowRight className="h-4 w-4" /></>) : (<><Smartphone className="h-4 w-4" /> Pass the phone to {answerer}</>)}
              </button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
