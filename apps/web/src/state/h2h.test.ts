import { describe, it, expect } from 'vitest';
import { h2hReducer, startH2H, scores, winner, isSuddenDeath, currentQuestion, type H2HState } from './h2h';
import type { LoadedQuestion } from './quiz';
import type { Pair } from '@/lib/h2h';

const q = (id: string): LoadedQuestion => ({ id, question_text: id, options: ['a', 'b', 'c', 'd'], correctIndex: 0, explanation: null, fun_fact: null, category_slug: 'x' });
const pair = (n: number): Pair => [q(`a${n}`), q(`b${n}`)];

function answer(s: H2HState, right: boolean): H2HState {
  s = h2hReducer(s, { type: 'SELECT', chosenIndex: right ? 0 : 1 });
  s = h2hReducer(s, { type: 'ANSWER', elapsedMs: 1000 });
  return h2hReducer(s, { type: 'NEXT' });
}

describe('h2hReducer', () => {
  it('alternates A then B on their own questions and keeps score', () => {
    let s = startH2H(['A', 'B'], [pair(1), pair(2)], [], 0);
    expect(currentQuestion(s).id).toBe('a1');
    s = answer(s, true);
    expect(currentQuestion(s).id).toBe('b1');
    s = answer(s, false);
    expect(currentQuestion(s).id).toBe('a2');
    expect(scores(s)).toEqual([1, 0]);
    s = answer(s, true); s = answer(s, true);
    expect(s.phase).toBe('finished');
    expect(winner(s)).toBe(0);
  });

  it('ignores lock-in with nothing selected', () => {
    const s = startH2H(['A', 'B'], [pair(1)], [], 0);
    expect(h2hReducer(s, { type: 'ANSWER', elapsedMs: 1 })).toBe(s);
  });

  it('goes to sudden death on a tie and stops at the first decisive round', () => {
    let s = startH2H(['A', 'B'], [pair(1)], [pair(8), pair(9)], 0);
    s = answer(s, true); s = answer(s, true);           // 1–1 → sudden death
    expect(s.phase).toBe('playing');
    expect(isSuddenDeath(s)).toBe(true);
    expect(currentQuestion(s).id).toBe('a8');
    s = answer(s, false); s = answer(s, true);           // 1–2
    expect(s.phase).toBe('finished');
    expect(winner(s)).toBe(1);
    expect(s.reserves).toHaveLength(1);
  });

  it('is a draw when still tied and reserves run out', () => {
    let s = startH2H(['A', 'B'], [pair(1)], [pair(9)], 0);
    s = answer(s, false); s = answer(s, false);
    s = answer(s, true); s = answer(s, true);
    expect(s.phase).toBe('finished');
    expect(winner(s)).toBeNull();
  });

  it('does not let team B finish the round in sudden death before answering', () => {
    let s = startH2H(['A', 'B'], [pair(1)], [pair(9)], 0);
    s = answer(s, true); s = answer(s, true);
    s = answer(s, true);                                  // A right in SD; B still to go
    expect(s.phase).toBe('playing');
    expect(s.team).toBe(1);
  });
});
