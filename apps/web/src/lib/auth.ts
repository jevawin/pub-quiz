import { supabase } from './supabase';
import { writesAllowed, NO_WRITE_SESSION_ID } from './writeGate';

let sessionPromise: Promise<string> | null = null;

export function ensureSessionId(): Promise<string> {
  // Write-gate (INVARIANTS #4): off production, never create an anonymous auth user. Resolve (not reject) so
  // callers like Play's onNext keep working; every writer is gated too, so the placeholder is never sent.
  if (!writesAllowed()) return Promise.resolve(NO_WRITE_SESSION_ID);
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const { data: existing } = await supabase.auth.getSession();
      if (existing.session) return existing.session.user.id;
      const { data, error } = await supabase.auth.signInAnonymously();
      if (error) throw error;
      if (!data.session) throw new Error('No session returned');
      return data.session.user.id;
    })();
  }
  return sessionPromise;
}

// Exported for tests only
export function __resetSessionPromise() {
  sessionPromise = null;
}
