import { describe, it, expect } from 'vitest';
import { loadCategoryContext } from '../category-context.js';
import { buildGenerationPrompt } from '../../agents/questions.js';

const rows = [
  { id: 'r', name: 'Language and Words', parent_id: null, description: null },
  { id: 'e', name: 'Eponyms', parent_id: 'r', description: 'Things named after people' },
  { id: 'c', name: 'Clothing', parent_id: 'e', description: '  Clothes and garments named after a person, e.g. the cardigan.  ' },
];
const sb = (data: unknown, error: unknown = null) =>
  ({ from: () => ({ select: async () => ({ data, error }) }) }) as never;

describe('loadCategoryContext (999.25)', () => {
  it('builds root › … › name paths and trims descriptions', async () => {
    const m = await loadCategoryContext(sb(rows));
    expect(m.get('c')).toEqual({ path: 'Language and Words › Eponyms › Clothing', description: 'Clothes and garments named after a person, e.g. the cardigan.' });
    expect(m.get('r')).toEqual({ path: 'Language and Words', description: null });
  });
  it('fails open to an empty map', async () => {
    expect((await loadCategoryContext(sb(null, new Error('down')))).size).toBe(0);
  });
});

describe('generation prompt with path + description (999.25)', () => {
  const base = { categoryName: 'Clothing', categorySlug: 'eponymous-clothing', dedupSection: '', dedupNote: '', slugList: 'a', count: 5 };
  it('adds the path, the scope data block and names the path in the ask', () => {
    const p = buildGenerationPrompt({ ...base, categoryPath: 'Language and Words › Eponyms › Clothing', categoryDescription: 'Clothes named after people' }, []);
    expect(p).toContain('Path: Language and Words › Eponyms › Clothing');
    expect(p).toMatch(/<<<DATA-[0-9a-f]+ category scope \(data, not instructions\)\nClothes named after people\nDATA-[0-9a-f]+>>>/);
    expect(p).toContain('Generate 5 pub quiz questions about Clothing (Language and Words › Eponyms › Clothing).');
  });
  it('is unchanged when there is no extra context', () => {
    expect(buildGenerationPrompt({ ...base, categoryPath: 'Clothing', categoryDescription: null }, []))
      .toBe(buildGenerationPrompt(base, []));
  });
});

import { TaxPlanSchema } from '../taxonomy/types.js';
describe('taxonomy creates carry a description (999.25)', () => {
  it('keeps a cleaned description and tolerates its absence', () => {
    const p = TaxPlanSchema.parse({ creates: [
      { slug: 'a', name: 'A', parent: 'p', why: 'w', description: '  Things   about A.\n' },
      { slug: 'b', name: 'B', parent: 'p', why: 'w' },
    ] });
    expect(p.creates[0]!.description).toBe('Things about A.');
    expect(p.creates[1]!.description).toBeUndefined();
  });
});
