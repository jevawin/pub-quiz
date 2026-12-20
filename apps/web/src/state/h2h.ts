// Head-to-head game state, 2026-12-20. Spec: docs/specs/2026-12-20-head-to-head.md
import type { Pair } from '@/lib/h2h';

export type Team = 0 | 1;
export type H2HAnswer = { round: number; team: Team; chosenIndex: number; isCorrect: boolean; elapsedMs: number };

export type H2HState = {
  phase: 'playing' | 'revealed' | 'finished';
  names: [string, string];
  rounds: Pair[];
  reserves: Pair[];
  /** Rounds before sudden death; rounds beyond this index are sudden death. */
  mainRounds: number;
  round: number;
  team: Team;
  selectedIndex: number | null;
  answers: H2HAnswer[];
  startedAt: number;
};

export type H2HAction =
  | { type: 'SELECT'; chosenIndex: number }
  | { type: 'ANSWER'; elapsedMs: number }
  | { type: 'NEXT' };

export function startH2H(names: [string, string], rounds: Pair[], reserves: Pair[], startedAt: number): H2HState {
  return { phase: 'playing', names, rounds, reserves, mainRounds: rounds.length, round: 0, team: 0, selectedIndex: null, answers: [], startedAt };
}

export function scores(s: Pick<H2HState, 'answers'>): [number, number] {
  const out: [number, number] = [0, 0];
  for (const a of s.answers) if (a.isCorrect) out[a.team]++;
  return out;
}

export function currentQuestion(s: H2HState) {
  return s.rounds[s.round]![s.team];
}

export function isSuddenDeath(s: H2HState): boolean {
  return s.round >= s.mainRounds;
}

/** null = draw (only once finished). */
export function winner(s: H2HState): Team | null {
  const [a, b] = scores(s);
  return a === b ? null : a > b ? 0 : 1;
}

export function h2hReducer(s: H2HState, action: H2HAction): H2HState {
  switch (action.type) {
    case 'SELECT':
      if (s.phase !== 'playing') return s;
      return { ...s, selectedIndex: action.chosenIndex };
    case 'ANSWER': {
      if (s.phase !== 'playing' || s.selectedIndex === null) return s;
      const q = currentQuestion(s);
      const a: H2HAnswer = { round: s.round, team: s.team, chosenIndex: s.selectedIndex, isCorrect: s.selectedIndex === q.correctIndex, elapsedMs: action.elapsedMs };
      return { ...s, phase: 'revealed', selectedIndex: null, answers: [...s.answers, a] };
    }
    case 'NEXT': {
      if (s.phase !== 'revealed') return s;
      if (s.team === 0) return { ...s, phase: 'playing', team: 1 };
      // Round complete.
      const next = s.round + 1;
      if (next < s.rounds.length) return { ...s, phase: 'playing', round: next, team: 0 };
      const [a, b] = scores(s);
      if (a === b && s.reserves.length > 0) {
        const [extra, ...rest] = s.reserves;
        return { ...s, phase: 'playing', rounds: [...s.rounds, extra!], reserves: rest, round: next, team: 0 };
      }
      return { ...s, phase: 'finished' };
    }
  }
}

const KEY = 'pq_active_h2h';
export function saveH2H(s: H2HState): void {
  try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
}
export function loadH2H(): H2HState | null {
  try { const raw = sessionStorage.getItem(KEY); return raw ? (JSON.parse(raw) as H2HState) : null; } catch { return null; }
}
export function clearH2H(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
}
