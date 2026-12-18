// Using MediaWiki Action API per D-09. Action API provides full article text
// extraction and is the long-term stable choice.

const BASE_URL = 'https://en.wikipedia.org/w/api.php';

// Politeness + resilience (2026-12-18): Wikimedia rate-limits bursts (429) — the three-source sample at
// concurrency 4 got 429 on every request. All calls go through one queue spaced WIKI_MIN_INTERVAL_MS apart,
// 429/5xx are retried with backoff (Retry-After honoured, capped), and a body without `query` (an API error
// object) is treated as "no result" instead of crashing on `.search` of undefined.
// Under vitest: no spacing and no retries unless a test opts in (other suites mock fetch and count calls).
const T = !!process.env.VITEST;
export const wikiTiming = { minIntervalMs: T ? 0 : 300, retries: T ? 0 : 4, baseBackoffMs: T ? 0 : 2000, maxBackoffMs: 30000 };
let lastStart = 0;
let chain: Promise<void> = Promise.resolve();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function slot(): Promise<void> {
  const mine = chain.then(async () => {
    const wait = lastStart + wikiTiming.minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastStart = Date.now();
  });
  chain = mine.catch(() => {});
  return mine;
}

async function wikiFetch(url: string, userAgent: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    await slot();
    const response = await fetch(url, { headers: { 'User-Agent': userAgent } });
    const retryable = response.status === 429 || (response.status >= 500 && response.status <= 599);
    if (response.ok || !retryable || attempt >= wikiTiming.retries) return response;
    const ra = Number(response.headers?.get?.('retry-after'));
    const backoff = Number.isFinite(ra) && ra > 0 ? ra * 1000 : wikiTiming.baseBackoffMs * 2 ** attempt;
    await sleep(Math.min(backoff, wikiTiming.maxBackoffMs));
  }
}

interface WikiQueryResponse {
  query?: {
    pages?: Array<{
      pageid?: number;
      missing?: boolean;
      title: string;
      extract?: string;
    }>;
    search?: Array<{
      title: string;
    }>;
  };
}

export async function getArticleText(
  title: string,
  userAgent: string,
  maxLength: number = 3000,
): Promise<string | null> {
  const params = new URLSearchParams({
    action: 'query',
    prop: 'extracts',
    explaintext: '1',
    titles: title,
    format: 'json',
    formatversion: '2',
  });

  const response = await wikiFetch(`${BASE_URL}?${params.toString()}`, userAgent);

  if (!response.ok) {
    throw new Error(`Wikipedia API error: ${response.status} ${response.statusText}`);
  }

  const data = (await response.json()) as WikiQueryResponse;
  const page = data?.query?.pages?.[0];

  if (!page || page.missing || !page.extract) {
    return null;
  }

  return page.extract.slice(0, maxLength);
}

export async function searchArticles(
  query: string,
  userAgent: string,
  limit: number = 10,
): Promise<string[]> {
  const params = new URLSearchParams({
    action: 'query',
    list: 'search',
    srsearch: query,
    srlimit: String(limit),
    format: 'json',
    formatversion: '2',
  });

  const response = await wikiFetch(`${BASE_URL}?${params.toString()}`, userAgent);

  if (!response.ok) {
    throw new Error(`Wikipedia API error: ${response.status} ${response.statusText}`);
  }

  const data = (await response.json()) as WikiQueryResponse;

  return (data?.query?.search ?? []).map((result) => result.title);
}
