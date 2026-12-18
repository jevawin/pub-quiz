import { describe as d, it, expect } from 'vitest';
import { initialPicker, toggle, selectAll, drillInto, back, quizSlugs, difficultyLocked, effectiveDifficulty, describe, isAll } from './picker';

const SCI = { slug: 'science', name: 'Science & Maths' };
const names: Record<string, string> = { chemistry: 'Chemistry', physics: 'Physics', history: 'History' };
const nameOf = (s: string) => names[s] ?? s;

d('picker', () => {
  it('starts at the top level on All', () => {
    const s = initialPicker();
    expect(isAll(s)).toBe(true);
    expect(quizSlugs(s)).toEqual(['general']);
    expect(describe(s, nameOf, 'Easy', 10)).toBe('All categories · Easy · 10 questions');
  });

  it('ticks and unticks; unticking the last returns to All', () => {
    let s = toggle(initialPicker(), 'history');
    expect(quizSlugs(s)).toEqual(['history']);
    s = toggle(s, 'history');
    expect(isAll(s)).toBe(true);
  });

  it('ticking every item stays picked (a single child must be pickable)', () => {
    let s = drillInto(initialPicker(), { slug: 'mathematics', name: 'Mathematics' });
    s = toggle(s, 'famous-mathematicians');
    expect(quizSlugs(s)).toEqual(['famous-mathematicians']);
    s = toggle(initialPicker(), 'a');
    s = toggle(s, 'b');
    expect(quizSlugs(s).sort()).toEqual(['a', 'b']);
  });

  it('drilling in resets to All of that parent and locks Mixed', () => {
    let s = toggle(initialPicker(), 'history');
    s = drillInto(s, SCI);
    expect(isAll(s)).toBe(true);
    expect(quizSlugs(s)).toEqual(['science']);
    expect(difficultyLocked(s)).toBe(true);
    expect(effectiveDifficulty(s, 'Hard')).toBe('Mixed');
    expect(describe(s, nameOf, 'Hard', 10)).toBe('All Science & Maths · Mixed · 10 questions');
  });

  it('picks within a level', () => {
    let s = drillInto(initialPicker(), SCI);
    s = toggle(s, 'chemistry');
    expect(describe(s, nameOf, 'Mixed', 10)).toBe('Chemistry · Mixed · 10 questions');
    s = toggle(s, 'physics');
    expect(quizSlugs(s).sort()).toEqual(['chemistry', 'physics']);
    expect(describe(s, nameOf, 'Mixed', 5)).toBe('2 categories · Mixed · 5 questions');
  });

  it('back resets to All at the level above and unlocks difficulty at top', () => {
    let s = drillInto(initialPicker(), SCI);
    s = toggle(s, 'chemistry');
    s = back(s);
    expect(s.path).toEqual([]);
    expect(isAll(s)).toBe(true);
    expect(difficultyLocked(s)).toBe(false);
    expect(effectiveDifficulty(s, 'Hard')).toBe('Hard');
  });

  it('selectAll clears picks', () => {
    const s = selectAll(toggle(initialPicker(), 'history'));
    expect(isAll(s)).toBe(true);
  });
});
