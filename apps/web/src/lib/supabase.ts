import { createClient } from '@supabase/supabase-js';
import { writesAllowed } from './writeGate';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

if (!url || !anonKey) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY');
}

export const supabase = createClient(url, anonKey, {
  auth: {
    // Write-gate (INVARIANTS #4). Off production the client must never touch /auth/v1: supabase-js refreshes an
    // EXPIRED stored session before any request (reads included), whatever autoRefreshToken says, so a login saved
    // on a preview/localhost before the gate would still write. Off production: no stored session is read or kept,
    // and no refresh timer. Evaluated once at load; the hostname can't change within a page.
    persistSession: writesAllowed(),
    autoRefreshToken: writesAllowed(),
    detectSessionInUrl: false,
  },
});
