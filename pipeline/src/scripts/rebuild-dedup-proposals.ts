#!/usr/bin/env node
/** Dedup step 4a: rebuild the unapplied cleanup proposals (RPC rebuild_dedup_proposals, migration 00052). Touches no question. */
import { createSupabaseClient } from '../lib/supabase.js';

async function main(): Promise<void> {
  const db = createSupabaseClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data, error } = await (db.rpc as unknown as (f: string) => Promise<{ data: unknown; error: { message: string } | null }>)('rebuild_dedup_proposals');
  if (error) throw new Error(error.message);
  console.log(`PROPOSALS\t${JSON.stringify(data)}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
