import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getArticleText, searchArticles, wikiTiming } from '../../src/lib/wikipedia.js';

const userAgent = 'TestAgent/1.0';

describe('Wikipedia helpers', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('getArticleText', () => {
    it('returns article extract text', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          query: {
            pages: [
              {
                pageid: 12345,
                title: 'Albert Einstein',
                extract: 'Albert Einstein was a German-born theoretical physicist.',
              },
            ],
          },
        }),
      };

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockResponse as unknown as Response);

      const result = await getArticleText('Albert Einstein', userAgent);
      expect(result).toBe('Albert Einstein was a German-born theoretical physicist.');
    });

    it('returns null for missing pages', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          query: {
            pages: [
              {
                title: 'Nonexistent Page',
                missing: true,
              },
            ],
          },
        }),
      };

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockResponse as unknown as Response);

      const result = await getArticleText('Nonexistent Page', userAgent);
      expect(result).toBeNull();
    });

    it('truncates content to maxLength', async () => {
      const longText = 'A'.repeat(5000);
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          query: {
            pages: [{ pageid: 1, title: 'Long', extract: longText }],
          },
        }),
      };

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockResponse as unknown as Response);

      const result = await getArticleText('Long', userAgent, 100);
      expect(result).not.toBeNull();
      expect(result!.length).toBe(100);
    });

    it('includes User-Agent header', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({
          query: { pages: [{ pageid: 1, title: 'Test', extract: 'text' }] },
        }),
      } as unknown as Response);

      await getArticleText('Test', userAgent);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const url = fetchSpy.mock.calls[0][0] as string;
      const options = fetchSpy.mock.calls[0][1] as RequestInit;
      expect(options.headers).toHaveProperty('User-Agent', userAgent);
      expect(url).toContain('formatversion=2');
    });
  });

  describe('searchArticles', () => {
    it('returns array of titles from search results', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          query: {
            search: [
              { title: 'Physics' },
              { title: 'Physics Today' },
              { title: 'Outline of physics' },
            ],
          },
        }),
      };

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockResponse as unknown as Response);

      const result = await searchArticles('Physics', userAgent, 3);
      expect(result).toEqual(['Physics', 'Physics Today', 'Outline of physics']);
    });

    it('includes User-Agent header and formatversion=2', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({
          query: { search: [] },
        }),
      } as unknown as Response);

      await searchArticles('Test', userAgent, 5);

      const url = fetchSpy.mock.calls[0][0] as string;
      const options = fetchSpy.mock.calls[0][1] as RequestInit;
      expect(options.headers).toHaveProperty('User-Agent', userAgent);
      expect(url).toContain('formatversion=2');
    });
  });

  describe('resilience (2026-12-18)', () => {
    const resp = (status: number, body: unknown = {}) => ({ ok: status === 200, status, statusText: String(status), headers: new Headers(), json: vi.fn().mockResolvedValue(body) }) as unknown as Response;
    it('retries 429 then succeeds', async () => {
      Object.assign(wikiTiming, { retries: 2, baseBackoffMs: 1 });
      const f = vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(resp(429))
        .mockResolvedValueOnce(resp(200, { query: { search: [{ title: 'Penicillin' }] } }));
      expect(await searchArticles('penicillin', userAgent, 1)).toEqual(['Penicillin']);
      expect(f).toHaveBeenCalledTimes(2);
      Object.assign(wikiTiming, { retries: 0, baseBackoffMs: 0 });
    });
    it('gives up after the retry budget and throws', async () => {
      Object.assign(wikiTiming, { retries: 1, baseBackoffMs: 1 });
      const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(resp(429));
      await expect(searchArticles('x', userAgent, 1)).rejects.toThrow(/429/);
      expect(f).toHaveBeenCalledTimes(2);
      Object.assign(wikiTiming, { retries: 0, baseBackoffMs: 0 });
    });
    it('an error body with no query = no results, not a crash', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(resp(200, { error: { code: 'ratelimited' } }));
      expect(await searchArticles('x', userAgent, 1)).toEqual([]);
      expect(await getArticleText('x', userAgent)).toBeNull();
    });
  });
});

