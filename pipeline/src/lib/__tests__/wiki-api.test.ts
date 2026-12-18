import { describe, it, expect } from 'vitest';
import { selectPassages, terms } from '../wiki-api.js';

describe('selectPassages', () => {
  it('returns short text unchanged', () => expect(selectPassages('short', 'q', 'a')).toBe('short'));
  it('keeps the lead and pulls in the paragraph that holds the answer, in order', () => {
    const lead = 'AFC Ajax is a Dutch professional football club based in Amsterdam, founded in 1900 by friends.';
    const filler = Array.from({ length: 200 }, (_, i) => `Filler paragraph number ${i} about the stadium, kit colours and supporters of the club.`);
    const fact = 'In 1995 Ajax won the UEFA Champions League final against Milan with a very young team of academy players.';
    const text = [lead, ...filler.slice(0, 150), fact, ...filler.slice(150)].join('\n');
    const out = selectPassages(text, 'Which Dutch club won the Champions League in 1995 with a young team?', 'Ajax', 1000);
    expect(out.startsWith(lead)).toBe(true);
    expect(out).toContain(fact);
    expect(out.length).toBeLessThanOrEqual(1000);
  });
  it('terms drops stopwords and accents', () => expect(terms('Which Café was the first?')).toEqual(['cafe']));
});
