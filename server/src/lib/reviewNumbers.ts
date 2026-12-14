/**
 * Database side of the review numbers (Admin → Test numbers): the sandbox switch and the saved review profile.
 * Pure rules: lib/reviewProfile.ts. The in-memory sets the synchronous checks read live in lib/reviewLogin.ts.
 */
import { prisma } from './prisma.js';
import { scoped } from './log.js';
import { encryptJson, decryptJson } from './pii.js';
import { loadPan } from './storedPan.js';
import { setReviewNumbers } from './reviewLogin.js';
import { saveReviewProfileDetails } from './mobilePrefill.js';
import { buildProfile, profileFromAccount, maskProfilePan, maskPhone, profileFilled, type TypedProfile } from './reviewProfile.js';
import type { DigitapDetails } from './digitap.js';

const log = scoped('reviewNumbers');
const REFRESH_MS = 30_000;

/** Load the active sandbox / profile numbers into memory. Safe to call any time; a failed read keeps the last list. */
export async function refreshReviewNumbers(): Promise<void> {
  try {
    const rows = await prisma.testLoginNumber.findMany({
      where: { active: true, OR: [{ sandbox: true }, { profileAt: { not: null } }] },
      select: { phone: true, sandbox: true, profileAt: true },
    });
    setReviewNumbers({
      sandbox: rows.filter((r) => r.sandbox).map((r) => r.phone),
      profile: rows.filter((r) => r.profileAt).map((r) => r.phone),
    });
  } catch (e: any) {
    log.warn('review numbers not refreshed', { error: String(e?.message ?? e) });
  }
}

let timer: NodeJS.Timeout | null = null;
export async function startReviewNumbersRefresh(): Promise<void> {
  await refreshReviewNumbers();
  if (!timer) {
    timer = setInterval(() => void refreshReviewNumbers(), REFRESH_MS);
    timer.unref();
  }
}

/** The saved profile of an active listed number, or null. Read straight from the database (no cache). */
async function profileFor(phone: string): Promise<DigitapDetails | null> {
  const row = await prisma.testLoginNumber.findUnique({ where: { phone }, select: { active: true, profileEnc: true } });
  if (!row?.active || !row.profileEnc) return null;
  return decryptJson<{ details: DigitapDetails }>(row.profileEnc).details ?? null;
}

/**
 * Called when a sign-in is accepted. For a listed number with a saved profile, the profile becomes the account's
 * details on file and fills its empty profile columns. Never throws, never fails a login.
 */
export async function applyReviewProfileAtLogin(user: { id: string; phone: string }): Promise<void> {
  try {
    const details = await profileFor(user.phone);
    if (details) await saveReviewProfileDetails(user.id, details);
  } catch (e: any) {
    log.error('review profile not applied at login', { userId: user.id, error: String(e?.message ?? e) });
  }
}

export type SaveProfileResult = { ok: true; name: string; maskedPan: string; filled: string[] } | { ok: false; errors: string[] };

async function store(id: string, details: DigitapDetails, source: string): Promise<SaveProfileResult> {
  await prisma.testLoginNumber.update({
    where: { id },
    data: {
      profileEnc: encryptJson({ details }),
      profileName: details.fullName ?? details.firstName ?? null,
      profileMaskedPan: maskProfilePan(details.pan!),
      profileSource: source,
      profileAt: new Date(),
    },
  });
  await refreshReviewNumbers();
  return { ok: true, name: details.fullName ?? '', maskedPan: maskProfilePan(details.pan!), filled: profileFilled(details) };
}

/** Save a profile an admin typed. */
export async function saveTypedProfile(id: string, input: TypedProfile): Promise<SaveProfileResult> {
  const built = buildProfile(input);
  if (!built.ok) return built;
  return store(id, built.details, 'typed');
}

/**
 * Save a profile copied from an existing customer's account, found by mobile number. The PAN is read and
 * re-encrypted on the server; nobody sees it.
 */
export async function saveProfileFromCustomer(id: string, fromPhone: string): Promise<SaveProfileResult> {
  const user = await prisma.user.findUnique({
    where: { phone: fromPhone },
    select: {
      id: true, phoneVerified: true, firstName: true, lastName: true, fullName: true, dob: true, gender: true,
      addressLine1: true, addressLine2: true, city: true, state: true, pincode: true, employment: true, monthlyIncome: true,
    },
  });
  if (!user || !user.phoneVerified) return { ok: false, errors: ['No verified customer account has that mobile number.'] };
  const pan = await loadPan(user.id).catch(() => '');
  const row = await prisma.mobilePrefill.findUnique({ where: { userId: user.id }, select: { status: true, dataEnc: true } });
  let lookedUp: DigitapDetails | null = null;
  if (row?.status === 'found' && row.dataEnc) {
    try { lookedUp = decryptJson<{ details: DigitapDetails }>(row.dataEnc).details ?? null; } catch { lookedUp = null; }
  }
  const usePan = pan || lookedUp?.pan || '';
  if (!usePan) return { ok: false, errors: ['That customer has no PAN on record.'] };
  const built = profileFromAccount({ pan: usePan, user, lookedUp });
  if (!built.ok) return { ok: false, errors: built.errors.map((e) => `That customer's record is incomplete: ${e}`) };
  return store(id, built.details, `copied from ${maskPhone(fromPhone)}`);
}

export async function clearProfile(id: string): Promise<void> {
  await prisma.testLoginNumber.update({
    where: { id },
    data: { profileEnc: null, profileName: null, profileMaskedPan: null, profileSource: null, profileAt: null },
  });
  await refreshReviewNumbers();
}
