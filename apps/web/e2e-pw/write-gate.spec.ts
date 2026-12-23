import { test, expect, type Page, type Request, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The Supabase host the build was made with (apps/web/.env.local or the environment).
function supabaseHost(): string {
  let url = process.env.VITE_SUPABASE_URL ?? '';
  if (!url) {
    try {
      const env = readFileSync(new URL('../.env.local', import.meta.url), 'utf8');
      url = env.match(/^VITE_SUPABASE_URL=['"]?([^'"\n]+)/m)?.[1] ?? '';
    } catch { /* fall through */ }
  }
  if (!url) throw new Error('VITE_SUPABASE_URL not found (env or apps/web/.env.local)');
  return new URL(url).hostname;
}
const SUPABASE_HOST = supabaseHost();
const PAGE_HOSTS = new Set(['localhost', '127.0.0.1', 'preview.quiz.test', 'quiz.evawin.uk']);

// Write-gate e2e (docs/INVARIANTS.md #4).
//
// Plays a real quiz in the built app with every Supabase request intercepted (nothing reaches the real DB):
// answers every question, sends question feedback, suggests a recategorisation, rates the quiz on the End screen,
// and starts with a leftover outbox row in localStorage. Then:
//   - on a preview-like host (localhost, preview.quiz.test): ZERO write requests, and no request the test doesn't
//     recognise;
//   - on the production hostname (quiz.evawin.uk): the same actions DO send every kind of write. This positive
//     control proves the test can see writes, so the zero above means something.

const PORT = 4173;

// Read-only RPCs the app is allowed to call anywhere, with fixture answers.
const READ_RPCS: Record<string, (body: Record<string, unknown>) => unknown> = {
  counts_by_root_category: () => [
    { root_slug: 'science', difficulty: 'easy', question_count: 40 },
    { root_slug: 'science', difficulty: 'normal', question_count: 40 },
    { root_slug: 'science', difficulty: 'hard', question_count: 40 },
  ],
  count_available_questions: () => 120,
  count_seen_in_category: () => 0,
  category_children: () => [],
  category_trail: () => [],
  question_breadcrumbs: () => [],
  random_published_questions_excluding: (body) =>
    Array.from({ length: Number(body.p_limit ?? 10) }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      question_text: `Fixture question ${i + 1}?`,
      correct_answer: `Right ${i + 1}`,
      distractors: [`Wrong A${i + 1}`, `Wrong B${i + 1}`, `Wrong C${i + 1}`],
      explanation: null,
      fun_fact: null,
      category_id: '00000000-0000-4000-8000-0000000000aa',
      category_slug: 'science',
    })),
};

type Kind = 'auth' | 'question_plays' | 'question_feedback' | 'question_recategorisations' | 'save_quiz_session';

function classify(req: Request): { read?: string; write?: Kind; unknown?: string } {
  const u = new URL(req.url());
  const p = u.pathname;
  if (p.startsWith('/auth/v1/')) return { write: 'auth' }; // signup (anonymous sign-in), token refresh, …
  const rpc = p.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/);
  if (rpc) {
    if (rpc[1] === 'save_quiz_session') return { write: 'save_quiz_session' };
    if (rpc[1]! in READ_RPCS) return { read: rpc[1] };
  }
  const table = p.match(/^\/rest\/v1\/([a-z_]+)$/)?.[1];
  if (table === 'question_plays' || table === 'question_feedback' || table === 'question_recategorisations') {
    return { write: table };
  }
  return { unknown: `${req.method()} ${p}` };
}

function fakeSession() {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const uid = '00000000-0000-4000-8000-00000000beef';
  return {
    access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: uid, exp: now + 3600, role: 'authenticated' })}.sig`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: now + 3600,
    refresh_token: 'fixture-refresh',
    user: { id: uid, aud: 'authenticated', role: 'authenticated', is_anonymous: true, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
  };
}

async function playEverything(page: Page, origin: string) {
  const writes: Kind[] = [];
  const unknown: string[] = [];

  await page.route(/.*/, async (route: Route) => {
    const req = route.request();
    const host = new URL(req.url()).hostname;
    if (PAGE_HOSTS.has(host)) return route.continue(); // the app's own assets
    if (host !== SUPABASE_HOST) {
      unknown.push(`off-site ${req.method()} ${host}`);
      return route.abort(); // nothing leaves the machine except to the (mocked) Supabase host
    }
    const c = classify(req);
    if (c.read) {
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(READ_RPCS[c.read]!(body)) });
    }
    if (c.write) {
      writes.push(c.write);
      if (c.write === 'auth') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fakeSession()) });
      }
      return route.fulfill({ status: c.write === 'save_quiz_session' ? 200 : 201, contentType: 'application/json', body: c.write === 'save_quiz_session' ? 'null' : '' });
    }
    unknown.push(c.unknown!);
    return route.abort(); // never let an unrecognised request through to the real project
  });

  // The real sites are https (a secure context). These test hosts are plain http, where crypto.randomUUID (used by
  // End.tsx) doesn't exist, so supply a stand-in. Test-only; it doesn't touch the write path.
  await page.addInitScript(() => {
    if (typeof crypto.randomUUID !== 'function') {
      (crypto as unknown as { randomUUID: () => string }).randomUUID = () =>
        '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
          (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0]! & (15 >> (Number(c) / 4)))).toString(16));
    }
  });

  // A login saved before the gate existed, now expired. supabase-js refreshes an expired stored session on ANY
  // request (reads included), so off production it must not be read at all.
  const ref = SUPABASE_HOST.split('.')[0];
  await page.addInitScript((key: string) => {
    if (!localStorage.getItem(key)) {
      const past = Math.floor(Date.now() / 1000) - 3600;
      localStorage.setItem(key, JSON.stringify({
        access_token: 'e30.e30.sig', token_type: 'bearer', expires_in: 3600, expires_at: past, refresh_token: 'stale-refresh',
        user: { id: '00000000-0000-4000-8000-0000000000aa', aud: 'authenticated', role: 'authenticated', is_anonymous: true, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
      }));
    }
  }, `sb-${ref}-auth-token`);

  // A row left in the outbox (e.g. from an earlier offline play). Production would flush it; a preview must not.
  await page.addInitScript(() => {
    const row = { session_id: 'old', question_id: 'q-old', chosen_option: 'x', is_correct: false, time_to_answer_ms: 1, played_at: '2026-01-01T00:00:00Z' };
    if (!localStorage.getItem('pub-quiz:outbox:question_plays:v1')) {
      localStorage.setItem('pub-quiz:outbox:question_plays:v1', JSON.stringify([{ payload: row, enqueuedAt: 1 }]));
    }
  });

  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: /^Play All categories/ }).click();

  // Question order is shuffled, so read which fixture is on screen and pick its right answer.
  let prev = '';
  for (let turn = 1; turn <= 10; turn++) {
    const heading = page.getByRole('heading', { name: /^Fixture question \d+\?$/ });
    // Wait for the NEXT question: onNext awaits the play write before advancing, so the old one can linger.
    await expect(heading).not.toHaveText(prev || '__none__');
    await expect(page.getByRole('button', { name: 'Lock In' })).toHaveCount(0);
    prev = (await heading.textContent())!;
    const i = Number(prev.match(/(\d+)/)![1]);
    if (turn === 1) {
      // Question feedback
      await page.getByRole('button', { name: 'Something wrong with this question?' }).click();
      await page.getByPlaceholder(/options don't make sense/).fill('e2e fixture feedback');
      await page.getByRole('button', { name: 'Submit feedback' }).click();
      // The player sees the normal thank-you on every host (on a preview nothing was sent).
      await expect(page.getByText('Thanks for the feedback!')).toBeVisible();
      // The modal's close (X) button has no accessible name; it is the only button left in the modal.
      await page.locator('div.fixed.inset-0').getByRole('button').first().click();
      // Recategorisation suggestion
      await page.getByRole('button', { name: 'Wrong?' }).click();
      await page.getByRole('button', { name: /Science|History|Geography|Sport|Music|Film/ }).first().click();
    }
    await page.getByRole('button', { name: `Right ${i}` }).click();
    await page.getByRole('button', { name: 'Lock In' }).click();
    await page.getByRole('button', { name: /^Next/ }).click();
  }

  // End screen: rating the quiz saves the session.
  await page.getByRole('button', { name: /Good/ }).first().click();
  await page.waitForTimeout(1500); // let fire-and-forget saves and the outbox flush run
  return { writes, unknown };
}

test.describe('write-gate (INVARIANTS #4)', () => {
  for (const host of ['localhost', 'preview.quiz.test']) {
    test(`preview-like host ${host}: zero write requests`, async ({ page }) => {
      const { writes, unknown } = await playEverything(page, `http://${host}:${PORT}`);
      expect(writes).toEqual([]);
      expect(unknown).toEqual([]);
      await expect(page.locator('#preview-badge')).toHaveText('PREVIEW');
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
      // The leftover outbox row is neither flushed nor dropped.
      const left = await page.evaluate(() => localStorage.getItem('pub-quiz:outbox:question_plays:v1'));
      expect(JSON.parse(left!)).toHaveLength(1);
    });
  }

  test('production hostname (positive control): every kind of write is attempted', async ({ page }) => {
    const { writes, unknown } = await playEverything(page, `http://quiz.evawin.uk:${PORT}`);
    expect(unknown).toEqual([]);
    for (const kind of ['auth', 'question_plays', 'question_feedback', 'question_recategorisations', 'save_quiz_session'] as const) {
      expect(writes, `expected a ${kind} write`).toContain(kind);
    }
    // 10 plays + the flushed leftover row.
    expect(writes.filter((w) => w === 'question_plays').length).toBeGreaterThanOrEqual(11);
    await expect(page.locator('#preview-badge')).toHaveCount(0);
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  });
});
