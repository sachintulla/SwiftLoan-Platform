/**
 * Reads the campaign / ad set / ad of ad installs whose Google Play text is stored but not opened yet.
 *   npm run ads:decode
 * Needs META_INSTALL_REFERRER_KEY (Meta App Dashboard -> App settings -> Basic -> Android -> Install Referrer Decryption Key).
 * The same work runs by itself every hour; this is for doing it at once after the key is set. Safe to run again.
 */
import 'dotenv/config';
import { prisma } from '../src/lib/prisma.js';
import { decodePendingAdInstalls } from '../src/lib/adInstallDecode.js';

const r = await decodePendingAdInstalls(100_000);
if (!r.keySet) console.log('META_INSTALL_REFERRER_KEY is not set (or is not 64 hex characters). Nothing was read.');
else console.log(`Ad installs waiting: ${r.tried}. Campaign read for: ${r.decoded}.${r.tried > r.decoded ? ' The rest could not be opened with this key.' : ''}`);
await prisma.$disconnect();
