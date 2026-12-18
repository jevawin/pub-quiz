import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { Setup } from './Setup';

const {
  mockFetchRandomQuestions, mockCountAvailableQuestions, mockFetchCountsByRootCategory,
  mockFetchCategoryChildren, mockFetchCategoryTrail, mockCountSeenInCategory,
} = vi.hoisted(() => ({
  mockFetchRandomQuestions: vi.fn(),
  mockCountAvailableQuestions: vi.fn(),
  mockFetchCountsByRootCategory: vi.fn(),
  mockFetchCategoryChildren: vi.fn(),
  mockFetchCategoryTrail: vi.fn(),
  mockCountSeenInCategory: vi.fn(),
}));

vi.mock('@/lib/questions', () => ({
  fetchRandomQuestions: mockFetchRandomQuestions,
  withCategoryTrails: async (q: unknown) => q,
  countAvailableQuestions: mockCountAvailableQuestions,
  fetchCountsByRootCategory: mockFetchCountsByRootCategory,
  fetchCategoryChildren: mockFetchCategoryChildren,
  fetchCategoryTrail: mockFetchCategoryTrail,
  countSeenInCategory: mockCountSeenInCategory,
}));

const SCIENCE_CHILDREN = [
  { slug: 'chemistry', name: 'Chemistry', question_count: 47, has_children: true },
  { slug: 'physics', name: 'Physics', question_count: 151, has_children: false },
  { slug: 'tiny', name: 'Tiny Topic', question_count: 4, has_children: false },
];

beforeEach(() => {
  localStorage.clear();
  mockFetchCategoryChildren.mockReset();
  mockFetchCategoryChildren.mockResolvedValue(SCIENCE_CHILDREN);
  mockFetchCategoryTrail.mockReset();
  mockFetchCategoryTrail.mockResolvedValue([]);
  mockCountSeenInCategory.mockReset();
  mockCountSeenInCategory.mockResolvedValue(30);
  mockFetchRandomQuestions.mockReset();
  mockCountAvailableQuestions.mockReset();
  mockCountAvailableQuestions.mockResolvedValue(100);
  mockFetchCountsByRootCategory.mockReset();
  mockFetchCountsByRootCategory.mockResolvedValue({
    science: { easy: 10, normal: 20, hard: 5, total: 35 },
    history: { easy: 3, normal: 7, hard: 2, total: 12 },
    geography: { easy: 1, normal: 2, hard: 3, total: 6 },
    'movies-and-tv': { easy: 0, normal: 0, hard: 0, total: 0 },
    music: { easy: 0, normal: 0, hard: 0, total: 0 },
    gaming: { easy: 0, normal: 0, hard: 0, total: 0 },
    sports: { easy: 0, normal: 0, hard: 0, total: 0 },
    'food-and-drink': { easy: 0, normal: 0, hard: 0, total: 0 },
    literature: { easy: 0, normal: 0, hard: 0, total: 0 },
    'art-and-design': { easy: 0, normal: 0, hard: 0, total: 0 },
    technology: { easy: 0, normal: 0, hard: 0, total: 0 },
    'nature-and-animals': { easy: 0, normal: 0, hard: 0, total: 0 },
  });
});

function renderSetup(initialEntry = '/') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/" element={<Setup />} />
        <Route path="/play" element={<div data-testid="play-screen">Play</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('Setup screen', () => {
  it('renders with all categories selected by default', () => {
    renderSetup('/');

    // All button should be visually active (all categories selected by default)
    const allButton = screen.getByRole('button', { name: /^all\b/i });
    expect(allButton).toBeInTheDocument();

    // Difficulty default: Mixed
    const mixedRadio = screen.getByRole('radio', { name: /^mixed$/i });
    expect(mixedRadio).toBeChecked();

    // Count default: 10
    const tenRadio = screen.getByRole('radio', { name: /^10$/ });
    expect(tenRadio).toBeChecked();
  });

  it('pre-fills from query params ?cat=science&diff=Hard&n=5', () => {
    renderSetup('/?cat=science&diff=Hard&n=5');

    // Science is pre-ticked: the Play sub-line names it
    expect(screen.getByRole('button', { name: /play.*science & maths · hard · 5 questions/i })).toBeInTheDocument();

    const hardRadio = screen.getByRole('radio', { name: /^hard$/i });
    expect(hardRadio).toBeChecked();

    const fiveRadio = screen.getByRole('radio', { name: /^5$/ });
    expect(fiveRadio).toBeChecked();
  });

  it('falls back to defaults on invalid query params', () => {
    renderSetup('/?cat=bogus&diff=xxx&n=7');

    const mixedRadio = screen.getByRole('radio', { name: /^mixed$/i });
    expect(mixedRadio).toBeChecked();

    const tenRadio = screen.getByRole('radio', { name: /^10$/ });
    expect(tenRadio).toBeChecked();
  });

  it('shows privacy notice text', () => {
    renderSetup('/');

    expect(
      screen.getByText(/we log which answers you pick to improve questions\. no personal data\./i)
    ).toBeInTheDocument();
  });

  it('clicking Play calls fetchRandomQuestions and navigates to /play', async () => {
    const user = userEvent.setup();
    const stubQuestions = [
      { id: 'q1', question_text: 'Q1', options: ['A', 'B', 'C', 'D'], correctIndex: 0, explanation: null },
    ];
    mockFetchRandomQuestions.mockResolvedValue(stubQuestions);

    renderSetup('/');

    const playButton = screen.getAllByRole('button', { name: /play/i })[0]!;
    await user.click(playButton);

    await waitFor(() => {
      // All categories selected → passes ['general'], default difficulty is Mixed
      expect(mockFetchRandomQuestions).toHaveBeenCalledWith('Mixed', ['general'], 10);
    });

    await waitFor(() => {
      expect(screen.getByTestId('play-screen')).toBeInTheDocument();
    });
  });

  it('renders per-pill counts after fetchCountsByRootCategory resolves', async () => {
    renderSetup('/');

    const scienceButton = await screen.findByRole('button', { name: /science.*35/i });
    expect(scienceButton).toBeInTheDocument();
    const historyButton = screen.getByRole('button', { name: /history.*12/i });
    expect(historyButton).toBeInTheDocument();
  });

  it('updates pill counts when difficulty changes', async () => {
    const user = userEvent.setup();
    renderSetup('/');

    // Wait for initial counts to load (Mixed → total)
    await screen.findByRole('button', { name: /science.*35/i });

    // Switch to Easy
    await user.click(screen.getByRole('radio', { name: /^easy$/i }));

    // Science easy = 10
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /science.*10/i })).toBeInTheDocument();
    });

    // Switch to Hard
    await user.click(screen.getByRole('radio', { name: /^hard$/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /science.*5/i })).toBeInTheDocument();
    });
  });

  it('pool count reflects deduped count_available_questions result for selected categories', async () => {
    // Mock the RPC to return a known deduped total (47 unique Qs across science+history).
    mockCountAvailableQuestions.mockResolvedValue(47);

    const user = userEvent.setup();
    renderSetup('/');

    await screen.findByRole('button', { name: /science.*35/i });

    await user.click(screen.getByRole('button', { name: /^all\b/i }));
    await user.click(screen.getByRole('button', { name: /science.*35/i }));
    await user.click(screen.getByRole('button', { name: /history.*12/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^all\s*47$/i })).toBeInTheDocument();
    });
  });

  it('renders pills without counts when fetchCountsByRootCategory rejects', async () => {
    mockFetchCountsByRootCategory.mockRejectedValueOnce(new Error('network'));

    renderSetup('/');

    // Plain label visible; no crash
    const scienceButton = await screen.findByRole('button', { name: /^science & maths$/i });
    expect(scienceButton).toBeInTheDocument();
  });

  it('has one Play button, titled Pub Quiz, with the quiz description as a sub-line', () => {
    renderSetup('/');
    expect(screen.getByRole('heading', { name: /pub quiz/i })).toBeInTheDocument();
    const plays = screen.getAllByRole('button', { name: /play/i });
    expect(plays).toHaveLength(1);
    expect(plays[0]).toHaveTextContent('All categories · Mixed · 10 questions');
  });

  it('drills into a category: All of that category, children only, small ones hidden, Mixed locked', async () => {
    const user = userEvent.setup();
    renderSetup('/?diff=Hard');

    await user.click(screen.getByRole('button', { name: /open science & maths/i }));

    expect(mockFetchCategoryChildren).toHaveBeenCalledWith('science');
    expect(await screen.findByRole('button', { name: /chemistry.*47/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^all science & maths/i })).toBeInTheDocument();
    expect(screen.queryByText(/tiny topic/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /history/i })).not.toBeInTheDocument();
    // chevron only where there are grandchildren
    expect(screen.getByRole('button', { name: /open chemistry/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /open physics/i })).not.toBeInTheDocument();
    // Mixed forced
    expect(screen.getByRole('radio', { name: /^mixed$/i })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^hard$/i })).toBeDisabled();
    expect(screen.getByText(/sub-category quizzes are mixed difficulty/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^play/i })).toHaveTextContent('All Science & Maths · Mixed · 10 questions');
  });

  it('plays the ticked sub-categories at Mixed', async () => {
    const user = userEvent.setup();
    mockFetchRandomQuestions.mockResolvedValue([]);
    renderSetup('/?diff=Hard');

    await user.click(screen.getByRole('button', { name: /open science & maths/i }));
    await user.click(await screen.findByRole('button', { name: /chemistry.*47/i }));
    expect(screen.getByRole('button', { name: /^play/i })).toHaveTextContent('Chemistry · Mixed · 10 questions');
    await user.click(screen.getByRole('button', { name: /^play/i }));

    await waitFor(() => {
      expect(mockFetchRandomQuestions).toHaveBeenCalledWith('Mixed', ['chemistry'], 10);
    });
  });

  it('Back returns to the top level on All and restores the chosen difficulty', async () => {
    const user = userEvent.setup();
    renderSetup('/?diff=Hard');

    await user.click(screen.getByRole('button', { name: /open science & maths/i }));
    await user.click(await screen.findByRole('button', { name: /chemistry.*47/i }));
    await user.click(screen.getByRole('button', { name: /back/i }));

    expect(screen.getByRole('radio', { name: /^hard$/i })).toBeChecked();
    expect(screen.getByRole('button', { name: /^play/i })).toHaveTextContent('All categories · Hard · 10 questions');
  });

  it('shows the played count for the level you are in', async () => {
    const user = userEvent.setup();
    localStorage.setItem('pq_seen_questions', JSON.stringify({ a: 1, b: 1, c: 1 }));
    renderSetup('/');

    expect(screen.getByText(/3 questions played and hidden/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /open science & maths/i }));
    expect(await screen.findByText(/30 played in science & maths/i)).toBeInTheDocument();
    expect(mockCountSeenInCategory).toHaveBeenCalledWith('science');
  });

  it('Clear memory inside a level warns it clears everything, and Cancel keeps it', async () => {
    const user = userEvent.setup();
    localStorage.setItem('pq_seen_questions', JSON.stringify({ a: 1, b: 1, c: 1 }));
    renderSetup('/');

    await user.click(screen.getByRole('button', { name: /open science & maths/i }));
    await user.click(await screen.findByRole('button', { name: /clear memory/i }));
    expect(screen.getByText(/this clears all 3 played questions, not just science & maths/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(localStorage.getItem('pq_seen_questions')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: /clear memory/i }));
    await user.click(screen.getByRole('button', { name: /^clear all$/i }));
    expect(localStorage.getItem('pq_seen_questions')).toBeNull();
  });

  it('deep link to sub-categories opens their level with them ticked', async () => {
    mockFetchCategoryTrail.mockImplementation(async (slug: string) => [
      { depth: 0, slug: 'science', name: 'Science & Maths', parent_slug: null },
      { depth: 1, slug, name: slug, parent_slug: 'science' },
    ]);
    renderSetup('/?cat=chemistry,physics');

    expect(await screen.findByRole('button', { name: /chemistry.*47/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^play/i })).toHaveTextContent('2 categories · Mixed · 10 questions');
  });

  it('deep link mixing parents falls back to All categories', async () => {
    mockFetchCategoryTrail.mockImplementation(async (slug: string) => [
      { depth: 0, slug: slug === 'chemistry' ? 'science' : 'history', name: 'x', parent_slug: null },
      { depth: 1, slug, name: slug, parent_slug: slug === 'chemistry' ? 'science' : 'history' },
    ]);
    renderSetup('/?cat=chemistry,ancient-rome');
    await waitFor(() => expect(mockFetchCategoryTrail).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: /^play/i })).toHaveTextContent('All categories · Mixed · 10 questions');
  });
});
