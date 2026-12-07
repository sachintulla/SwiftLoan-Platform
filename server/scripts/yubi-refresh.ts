/**
 * Asks Yubi for the latest status of people sent in the background (lib/yubiBackground.ts), by hand.
 *   npm run yubi:refresh                 20 people, once (a first, small check)
 *   npm run yubi:refresh -- --limit=5    5 people
 *   npm run yubi:refresh -- --all        keep going, 20 a minute, until nobody is left
 * Works whether or not the Admin → Timings switch is on. Safe to stop and run again: it carries on where it stopped.
 * Prints referral ids and status codes only (no names, no numbers).
 */
import 'dotenv/config';
import { prisma } from '../src/lib/prisma.js';
import { refreshTimings } from '../src/lib/timingsStore.js';
import { yubiBackgroundTick } from '../src/lib/yubiBackground.js';

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}`));
const limit = Math.max(1, Math.min(20, parseInt((arg('limit') ?? '').split('=')[1] ?? '20', 10) || 20));
const all = !!arg('all');

await refreshTimings().catch(() => {});
let asked = 0, changed = 0, failed = 0;
for (;;) {
  const started = Date.now();
  const r = await yubiBackgroundTick({ force: true, limit });
  if (r.skipped) { console.log(r.skipped === 'yubi_off' ? 'Yubi is not set up on this server (no keys). Nothing was asked.' : `Skipped: ${r.skipped}`); break; }
  asked += r.asked; changed += r.changed.length; failed += r.failed;
  for (const c of r.changed) console.log(`  ${c.id}: ${c.from ?? '(no status)'} -> ${c.to ?? '(no status)'}`);
  console.log(`Asked ${r.asked}, changed ${r.changed.length}, no answer ${r.failed}, still waiting ${r.remaining}.`);
  if (!all || r.asked === 0 || r.remaining === 0) break;
  // 20 a minute at most: wait out the rest of the minute.
  const left = 60_000 - (Date.now() - started);
  if (left > 0) await new Promise((res) => setTimeout(res, left));
}
console.log(`Done. Asked ${asked} in all, ${changed} changed, ${failed} gave no answer.`);
await prisma.$disconnect();
process.exit(0);
