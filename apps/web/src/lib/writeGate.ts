// Hostname write-gate (docs/INVARIANTS.md #4).
//
// Previews, localhost, smoke tests and e2e all talk to the PRODUCTION Supabase project, so only the two
// production hostnames may write to it: anonymous sign-in, question plays, quiz sessions, feedback,
// recategorisations and the outbox flush. Everything else reads only.
//
// Fails CLOSED: an unknown, unreadable or empty hostname means no writes. Exact match only — a preview such as
// `abcd1234-quiz.jevawin.workers.dev` or `quiz.evawin.uk.example.com` must NOT match.

export const PRODUCTION_HOSTS: readonly string[] = ['quiz.evawin.uk', 'quiz.jevawin.workers.dev'];

function currentHostname(): string {
  try {
    return typeof window !== 'undefined' && window.location ? window.location.hostname : '';
  } catch {
    return '';
  }
}

/** True only on a production hostname. Pass `hostname` to test; default is the page's own. */
export function writesAllowed(hostname: string = currentHostname()): boolean {
  if (typeof hostname !== 'string' || hostname === '') return false;
  // Hostnames are case-insensitive; a trailing dot (FQDN form) is the same host.
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return PRODUCTION_HOSTS.includes(h);
}

/** Placeholder session id handed to callers when writes are off. Never sent anywhere. */
export const NO_WRITE_SESSION_ID = 'preview-no-writes';

/**
 * Mark a non-production page: robots `noindex` meta tag + a visible PREVIEW badge.
 * Safe to call more than once. Does nothing on a production hostname.
 */
export function markNonProduction(doc: Document = document, hostname: string = currentHostname()): void {
  if (writesAllowed(hostname)) return;
  try {
    if (!doc.querySelector('meta[name="robots"]')) {
      const meta = doc.createElement('meta');
      meta.name = 'robots';
      meta.content = 'noindex, nofollow';
      doc.head.appendChild(meta);
    }
    if (!doc.getElementById('preview-badge')) {
      const badge = doc.createElement('div');
      badge.id = 'preview-badge';
      badge.setAttribute('role', 'status');
      badge.setAttribute('aria-label', 'Preview site: nothing you do here is saved');
      badge.title = 'Preview: nothing you do here is saved';
      badge.textContent = 'PREVIEW';
      badge.className = 'preview-badge';
      doc.body.appendChild(badge);
    }
  } catch {
    /* marking is cosmetic; the write-gate itself does not depend on it */
  }
}
