import { createClient } from '@supabase/supabase-js';
import { writesAllowed } from './writeGate';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

if (!url || !anonKey) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY');
}

export const supabase = createClient(url, anonKey, {
  auth: {
    persistSession: true,
    // Off production there is no session to refresh (INVARIANTS #4); a stale stored one must not hit auth.
    autoRefreshToken: writesAllowed(),
    detectSessionInUrl: false,
  },
});
