import { getArticleText, searchArticles } from './wikipedia.js';
import type { WikiApi } from './three-source.js';

/** Characters of Wikipedia text sent per article to the three-source check. */
export const WIKI_EXTRACT_CHARS = 6000;
/** Whole-article fetch cap before passage selection (long articles are ~100-200k). */
const FULL_ARTICLE_CHARS = 300_000;

const STOP = new Set(['the', 'and', 'for', 'with', 'which', 'what', 'who', 'whom', 'whose', 'was', 'were', 'is', 'are',
  'did', 'does', 'from', 'that', 'this', 'into', 'his', 'her', 'its', 'their', 'how', 'many', 'much', 'when', 'where',
  'in', 'on', 'of', 'to', 'a', 'an', 'by', 'at', 'as', 'or', 'be', 'it', 'has', 'have', 'had', 'first', 'name', 'called']);

export function terms(s: string): string[] {
  return [...new Set(s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)))];
}

/**
 * Pick the passages most likely to hold the fact (2026-12-18): the 50-question sample failed Wikipedia on 19/50,
 * mostly because the fact sat past the first 6,000 chars (e.g. Ajax's 1995 Champions League win). Keeps the lead
 * paragraph, then the paragraphs scoring highest on answer terms (x3) + question terms, in article order.
 */
export function selectPassages(text: string, focus: string, answer: string, max = WIKI_EXTRACT_CHARS): string {
  if (text.length <= max) return text;
  const paras = text.split(/\n+/).map((p) => p.trim()).filter((p) => p.length > 40);
  if (paras.length === 0) return text.slice(0, max);
  const qt = terms(focus);
  const at = terms(answer);
  const scored = paras.map((p, i) => {
    const pt = new Set(terms(p));
    const s = at.filter((t) => pt.has(t)).length * 3 + qt.filter((t) => pt.has(t)).length;
    return { i, p, s };
  });
  const pick = new Set<number>([0]);
  let used = Math.min(paras[0].length, max);
  for (const c of [...scored].sort((x, y) => y.s - x.s || x.i - y.i)) {
    if (c.s === 0 || used >= max) break;
    if (pick.has(c.i) || used + c.p.length > max) continue;
    pick.add(c.i);
    used += c.p.length;
  }
  return [...pick].sort((x, y) => x - y).map((i) => paras[i]).join('\n\n').slice(0, max);
}

export function wikiApi(userAgent: string, maxChars = WIKI_EXTRACT_CHARS): WikiApi {
  return {
    search: (q, n) => searchArticles(q, userAgent, n),
    text: (t) => getArticleText(t, userAgent, maxChars),
    passages: async (t, focus, answer) => {
      const full = await getArticleText(t, userAgent, FULL_ARTICLE_CHARS);
      return full ? selectPassages(full, focus, answer, maxChars) : null;
    },
  };
}
