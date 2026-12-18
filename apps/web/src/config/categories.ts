// Every top-level (root) category in the DB + the virtual 'general' option. 2026-12-18: the four roots added by the
// taxonomy work (language-and-words, politics, pop-culture, religion-and-mythology) were missing here, so players
// could neither pick them nor suggest them under "Wrong?".
// 2026-12-18 (Jamie): religion-and-mythology split into 'mythology' (slug renamed) + new root 'religion'.
// If a slug here does not match the DB, the RPC will return zero rows -- keep in sync.

import type { LucideIcon } from 'lucide-react';
import {
  LayoutGrid, Atom, Landmark, Globe, Clapperboard, Music,
  Gamepad2, Trophy, UtensilsCrossed, BookOpen, Palette, Cpu, TreePine,
  Languages, Vote, Star, Sparkles, HandHeart,
} from 'lucide-react';

export type CategoryOption = { slug: string; label: string; icon: LucideIcon };

export const CATEGORY_OPTIONS: readonly CategoryOption[] = [
  { slug: 'general', label: 'General', icon: LayoutGrid },
  { slug: 'science', label: 'Science & Maths', icon: Atom },
  { slug: 'history', label: 'History', icon: Landmark },
  { slug: 'geography', label: 'Geography', icon: Globe },
  { slug: 'movies-and-tv', label: 'Movies and TV', icon: Clapperboard },
  { slug: 'music', label: 'Music', icon: Music },
  { slug: 'gaming', label: 'Gaming', icon: Gamepad2 },
  { slug: 'sports', label: 'Sports', icon: Trophy },
  { slug: 'food-and-drink', label: 'Food and Drink', icon: UtensilsCrossed },
  { slug: 'literature', label: 'Literature', icon: BookOpen },
  { slug: 'art-and-design', label: 'Art and Design', icon: Palette },
  { slug: 'technology', label: 'Technology', icon: Cpu },
  { slug: 'nature-and-animals', label: 'Nature and Animals', icon: TreePine },
  { slug: 'language-and-words', label: 'Language and Words', icon: Languages },
  { slug: 'politics', label: 'Politics', icon: Vote },
  { slug: 'pop-culture', label: 'Pop Culture', icon: Star },
  { slug: 'mythology', label: 'Mythology', icon: Sparkles },
  { slug: 'religion', label: 'Religion', icon: HandHeart },
];

export const CATEGORY_MAP = new Map(CATEGORY_OPTIONS.map((c) => [c.slug, c]));

/** Given any slug (including subcategory), return the best matching category option. */
export function findCategory(slug: string): CategoryOption {
  // Exact match
  const exact = CATEGORY_MAP.get(slug);
  if (exact) return exact;
  // Fallback: format slug as label, use LayoutGrid as icon
  const label = slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return { slug, label, icon: LayoutGrid };
}

export const DEFAULT_CATEGORY = 'general';
export const QUESTION_COUNTS = [5, 10, 15, 20] as const;
export type QuestionCount = (typeof QUESTION_COUNTS)[number];

export function isValidCategory(slug: string): boolean {
  return CATEGORY_OPTIONS.some((c) => c.slug === slug);
}

export function isValidCount(n: number): n is QuestionCount {
  return (QUESTION_COUNTS as readonly number[]).includes(n);
}
