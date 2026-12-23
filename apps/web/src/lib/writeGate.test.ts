import { describe, it, expect, beforeEach } from 'vitest';
import { writesAllowed, markNonProduction, PRODUCTION_HOSTS, NO_WRITE_SESSION_ID } from './writeGate';

describe('writesAllowed (INVARIANTS #4)', () => {
  it('allows exactly the two production hostnames', () => {
    expect(PRODUCTION_HOSTS).toEqual(['quiz.evawin.uk', 'quiz.jevawin.workers.dev']);
    expect(writesAllowed('quiz.evawin.uk')).toBe(true);
    expect(writesAllowed('quiz.jevawin.workers.dev')).toBe(true);
  });

  it('is case-insensitive and accepts the trailing-dot FQDN form', () => {
    expect(writesAllowed('QUIZ.Evawin.UK')).toBe(true);
    expect(writesAllowed('quiz.evawin.uk.')).toBe(true);
  });

  it.each([
    ['a Cloudflare version preview', '3ecde9b9-quiz.jevawin.workers.dev'],
    ['a branch preview', 'dev-write-gate-quiz.jevawin.workers.dev'],
    ['localhost', 'localhost'],
    ['loopback IP', '127.0.0.1'],
    ['LAN IP', '192.168.1.10'],
    ['a suffix attack', 'quiz.evawin.uk.evil.example'],
    ['a prefix attack', 'evilquiz.evawin.uk'],
    ['a subdomain of prod', 'www.quiz.evawin.uk'],
    ['the parent domain', 'evawin.uk'],
    ['the workers.dev account root', 'jevawin.workers.dev'],
    ['empty', ''],
  ])('refuses %s (%s)', (_label, host) => {
    expect(writesAllowed(host)).toBe(false);
  });

  it('fails closed on a non-string', () => {
    expect(writesAllowed(undefined as unknown as string)).toBe(false);
    expect(writesAllowed(null as unknown as string)).toBe(false);
  });

  it('uses the page hostname by default (jsdom = localhost = off)', () => {
    expect(window.location.hostname).toBe('localhost');
    expect(writesAllowed()).toBe(false);
  });

  it('the placeholder session id is not a UUID, so it can never pass as a real auth uid', () => {
    expect(NO_WRITE_SESSION_ID).not.toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('markNonProduction', () => {
  beforeEach(() => {
    document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
    document.getElementById('preview-badge')?.remove();
  });

  it('adds noindex and a visible PREVIEW badge off production, once', () => {
    markNonProduction(document, 'abcd1234-quiz.jevawin.workers.dev');
    markNonProduction(document, 'abcd1234-quiz.jevawin.workers.dev');
    const metas = document.head.querySelectorAll('meta[name="robots"]');
    expect(metas).toHaveLength(1);
    expect(metas[0]!.getAttribute('content')).toContain('noindex');
    const badges = document.querySelectorAll('#preview-badge');
    expect(badges).toHaveLength(1);
    expect(badges[0]!.textContent).toBe('PREVIEW');
  });

  it.each(PRODUCTION_HOSTS)('does nothing on %s', (host) => {
    markNonProduction(document, host);
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
    expect(document.getElementById('preview-badge')).toBeNull();
  });
});
