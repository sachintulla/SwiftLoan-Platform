/**
 * Reads the campaign / ad set / ad for ad installs whose Play text is stored but not opened yet.
 * That happens when the install was recorded before Meta's key was set (env META_INSTALL_REFERRER_KEY), so setting the
 * key later fills the waiting installs in by itself. Runs hourly (jobs/tracking.jobs.ts); also `npm run ads:decode`.
 * Only a success is marked: with a wrong key nothing is written, and the same rows are simply tried again.
 */
import { prisma } from './prisma.js';
import { scoped } from './log.js';
import { decodeAdReferrer, referrerKey } from './metaInstallReferrer.js';

const log = scoped('ad-install-decode');

export async function decodePendingAdInstalls(limit = 1000): Promise<{ tried: number; decoded: number; keySet: boolean }> {
  const key = referrerKey();
  if (!key) return { tried: 0, decoded: 0, keySet: false };
  const waiting = await prisma.appDownload.findMany({
    where: { playReferrer: { not: null }, adDecodedAt: null, campaignId: { startsWith: 'meta_' } },
    orderBy: { installedAt: 'desc' },
    take: limit,
    select: { id: true, playReferrer: true },
  });
  let decoded = 0;
  for (const row of waiting) {
    const details = decodeAdReferrer(row.playReferrer, key);
    if (!details) continue;
    await prisma.appDownload.update({ where: { id: row.id }, data: { ...details, adDecodedAt: new Date() } });
    decoded++;
  }
  if (waiting.length) log.info('ad installs decoded', { tried: waiting.length, decoded });
  return { tried: waiting.length, decoded, keySet: true };
}
