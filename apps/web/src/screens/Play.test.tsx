import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import type { LoadedQuestion } from '@/state/quiz';

// Mock plays + auth before importing component
vi.mock('@/lib/plays', () => ({
  recordQuestionPlay: vi.fn().mockResolvedValue(undefined),
  recordRecategorisation: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/auth', () => ({
  ensureSessionId: vi.fn().mockResolvedValue('test-session-id'),
}));
vi.mock('@/lib/activeTimer', () => ({
  createActiveTimer: vi.fn(() => ({
    start: vi.fn(),
    pause: vi.fn(),
    reset: vi.fn(),
    elapsedMs: vi.fn(() => 1500),
    destroy: vi.fn(),
  })),
}));

import { Play } from './Play';
import { recordQuestionPlay, recordRecategorisation } from '@/lib/plays';

const mockRecordPlay = recordQuestionPlay as ReturnType<typeof vi.fn>;
const mockRecat = recordRecategorisation as ReturnType<typeof vi.fn>;

const stubQuestions: LoadedQuestion[] = [
  {
    id: 'q1',
    question_text: 'What is the capital of France?',
    options: ['London', 'Paris', 'Berlin', 'Madrid'],
    correctIndex: 1,
    explanation: 'Paris is the capital city of France.',
    fun_fact: 'Paris has only one stop sign.',
    category_slug: 'geography',
  },
  {
    id: 'q2',
    question_text: 'What is 2+2?',
    options: ['3', '4', '5', '6'],
    correctIndex: 1,
    explanation: 'Basic arithmetic.',
    category_slug: 'science',
  },
];

const stubConfig = { category: 'general', difficulty: 'Medium' as const, count: 2 };
const stubStartedAt = Date.now();

function renderPlay(state?: Record<string, unknown>) {
  const routeState = state ?? { questions: stubQuestions, config: stubConfig, startedAt: stubStartedAt };
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/play', state: routeState }]}>
      <Routes>
        <Route path="/" element={<div data-testid="home">Home</div>} />
        <Route path="/play" element={<Play />} />
        <Route path="/done" element={<div data-testid="done">Done</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockRecordPlay.mockReset().mockResolvedValue(undefined);
  sessionStorage.clear();
});

describe('Play screen', () => {
  it('deep-linking /play with no router state redirects to /', () => {
    render(
      <MemoryRouter initialEntries={['/play']}>
        <Routes>
          <Route path="/" element={<div data-testid="home">Home</div>} />
          <Route path="/play" element={<Play />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('home')).toBeInTheDocument();
  });

  it('renders the first question text and 4 option labels', () => {
    renderPlay();
    expect(screen.getByText('What is the capital of France?')).toBeInTheDocument();
    expect(screen.getByText('London')).toBeInTheDocument();
    expect(screen.getByText('Paris')).toBeInTheDocument();
    expect(screen.getByText('Berlin')).toBeInTheDocument();
    expect(screen.getByText('Madrid')).toBeInTheDocument();
  });

  it('selecting an option shows Lock In button without revealing answer', async () => {
    renderPlay();
    fireEvent.click(screen.getByText('Paris'));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /lock in/i })).toBeInTheDocument();
    });
    // Answer not yet revealed
    expect(screen.queryByText(/correct/i)).not.toBeInTheDocument();
  });

  it('Lock In confirms selection and reveals answer', async () => {
    renderPlay();
    fireEvent.click(screen.getByText('Paris'));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /lock in/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /lock in/i }));
    await waitFor(() => {
      expect(screen.getByText(/correct/i)).toBeInTheDocument();
    });
    // Explanation is deliberately NOT rendered since 2f8022c (2026-04-26); the fun fact is.
    expect(screen.queryByText('Paris is the capital city of France.')).not.toBeInTheDocument();
    expect(screen.getByText('Paris has only one stop sign.')).toBeInTheDocument();
  });

  it('clicking Next records play and advances', async () => {
    renderPlay();
    fireEvent.click(screen.getByText('Paris'));
    fireEvent.click(await screen.findByRole('button', { name: /lock in/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /next/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() => {
      expect(mockRecordPlay).toHaveBeenCalledWith(
        expect.objectContaining({
          question_id: 'q1',
          is_correct: true,
        }),
      );
    });
    await waitFor(() => {
      expect(screen.getByText('What is 2+2?')).toBeInTheDocument();
    });
  });

  it('after the last question, navigates to /done', async () => {
    renderPlay();
    // Q1: select + lock in + next
    fireEvent.click(screen.getByText('Paris'));
    fireEvent.click(await screen.findByRole('button', { name: /lock in/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /next/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /next/i }));

    await waitFor(() => {
      expect(screen.getByText('What is 2+2?')).toBeInTheDocument();
    });

    // Q2: select + lock in + next
    fireEvent.click(screen.getByText('4'));
    fireEvent.click(await screen.findByRole('button', { name: /lock in/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /next/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /next/i }));

    await waitFor(() => {
      expect(screen.getByTestId('done')).toBeInTheDocument();
    });
  });
  it('category suggestion shows a thank-you toast after it is saved', async () => {
    mockRecat.mockReset().mockResolvedValue(undefined);
    renderPlay();
    fireEvent.click(screen.getByText('Wrong?'));
    fireEvent.click(screen.getByRole('button', { name: /science/i }));
    expect(await screen.findByRole('status')).toHaveTextContent('Got your suggestion — thanks!');
    expect(mockRecat.mock.calls[0].slice(1)).toEqual(['q1', 'science']);
    expect(screen.queryByText('Which category does this belong to?')).not.toBeInTheDocument();
  });

  it('a failed category suggestion says so instead of thanking', async () => {
    mockRecat.mockReset().mockRejectedValue(new Error('rls'));
    renderPlay();
    fireEvent.click(screen.getByText('Wrong?'));
    fireEvent.click(screen.getByRole('button', { name: /science/i }));
    expect(await screen.findByRole('status')).toHaveTextContent("Couldn't send that suggestion");
  });
});
