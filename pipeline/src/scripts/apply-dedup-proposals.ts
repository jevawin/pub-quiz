#!/usr/bin/env node
/**
 * Dedup step 4a: hide (or un-hide) the duplicate questions in dedup_proposals, in chunks of 2,000
 * (RPCs apply_dedup_proposals / revert_dedup_proposals, migration 00053).
 *   npx tsx src/scripts/apply-dedup-proposals.ts            # apply (published -> parked)
 *   npx tsx src/scripts/apply-dedup-proposals.ts --revert   # undo (parked -> published)
 */
import { createSupabaseClient } from '../lib/supabase.js';

async function main(): Promise<void> {
  const fn = process.argv.includes('--revert') ? 'revert_dedup_proposals' : 'apply_dedup_proposals';
  const db = createSupabaseClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const rpc = db.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
  let total = 0;
  for (let i = 0; i < 50; i++) {
    const { data, error } = await rpc.call(db, fn, { p_limit: 2000 });
    if (error) throw new Error(`${fn}: ${error.message} (after ${total})`);
    const n = Number(data);
    total += n;
    console.log(`${fn}: chunk ${i + 1} changed ${n} (total ${total})`);
    if (n === 0) break;
  }
  console.log(`DONE\t${fn}\t${total}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
