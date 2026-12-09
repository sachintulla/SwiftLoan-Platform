/**
 * Lead quality for the admin Analytics page (owner, 2026-12-09): who came in (credit score, income, job, age, state), what
 * happened to them (applied, got an offer, no offer) and WHY people got no offer, so the team can show marketing what kind of
 * people their campaigns brought. Pure: the database side is lib/leadQualityDb.ts.
 *
 * People are counted once. The score and income come from Digitap at login (lib/mobilePrefill.ts) or what the person typed.
 * Only bands and counts leave the server, never one person's score.
 */
import { METRIC_STATUSES, CARD_GROUPS } from './peopleMetrics.js';
import type { CustomerStatusKey } from './customerStatus.js';

export interface LeadPerson {
  status: CustomerStatusKey;
  score: number | null;
  income: number | null;
  employment: string | null;
  dob: Date | null;
  state: string | null;
  /** The latest application's reason from the lender check (e.g. 'duplicate', 'not_eligible', 'technical'). */
  prequalifyReason: string | null;
}

export interface Band { key: string; label: string }

export const SCORE_BANDS: Band[] = [
  { key: 'lt600', label: 'Below 600' }, { key: '600', label: '600–649' }, { key: '650', label: '650–699' },
  { key: '700', label: '700–749' }, { key: '750', label: '750 and above' }, { key: 'none', label: 'No score' },
];
export function scoreBand(s: number | null): string {
  if (s == null || !Number.isFinite(s) || s <= 0) return 'none';
  return s < 600 ? 'lt600' : s < 650 ? '600' : s < 700 ? '650' : s < 750 ? '700' : '750';
}

export const INCOME_BANDS: Band[] = [
  { key: 'lt15', label: 'Below ₹15,000' }, { key: '15', label: '₹15,000–25,000' }, { key: '25', label: '₹25,000–50,000' },
  { key: '50', label: '₹50,000 and above' }, { key: 'none', label: 'Not known' },
];
/** Monthly income in whole rupees. */
export function incomeBand(inc: number | null): string {
  if (inc == null || !Number.isFinite(inc) || inc <= 0) return 'none';
  return inc < 15_000 ? 'lt15' : inc < 25_000 ? '15' : inc < 50_000 ? '25' : '50';
}

export const JOB_BANDS: Band[] = [
  { key: 'salaried', label: 'Salaried' }, { key: 'self_employed', label: 'Self-employed' }, { key: 'business_owner', label: 'Business owner' },
  { key: 'gig_worker', label: 'Gig worker' }, { key: 'student', label: 'Student' }, { key: 'retired', label: 'Retired' },
  { key: 'other', label: 'Other (homemaker etc.)' }, { key: 'none', label: 'Not known' },
];
export function jobBand(e: string | null): string {
  return e && JOB_BANDS.some((b) => b.key === e) ? e : 'none';
}

export const AGE_BANDS: Band[] = [
  { key: 'lt21', label: 'Under 21' }, { key: '21', label: '21–25' }, { key: '26', label: '26–35' }, { key: '36', label: '36–45' },
  { key: '46', label: '46 and above' }, { key: 'none', label: 'Not known' },
];
export function ageBand(dob: Date | null, now: Date): string {
  if (!dob || Number.isNaN(dob.getTime())) return 'none';
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const m = now.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < dob.getUTCDate())) age--;
  if (age < 16 || age > 100) return 'none';
  return age < 21 ? 'lt21' : age <= 25 ? '21' : age <= 35 ? '26' : age <= 45 ? '36' : '46';
}

const APPLIED = new Set<string>(METRIC_STATUSES.checked);
// Same split as the Dashboard / Customers cards (CARD_GROUPS), so the numbers tally: "got an offer" = Offer received +
// In progress + Disbursed; "no offer" = the Rejected card (incl. rejected by the lender after applying, and checks that failed).
const GOT_OFFER = new Set<string>([...CARD_GROUPS.offerReceived, ...CARD_GROUPS.inProgress, ...CARD_GROUPS.disbursed]);
const NO_OFFER = new Set<string>(CARD_GROUPS.rejected);
export type Outcome = 'not_applied' | 'offer' | 'no_offer' | 'pending';
export function outcomeOf(status: CustomerStatusKey): Outcome {
  if (!APPLIED.has(status)) return 'not_applied';
  if (GOT_OFFER.has(status)) return 'offer';
  if (NO_OFFER.has(status)) return 'no_offer';
  return 'pending'; // still checking, or the check failed
}

export const LOW_SCORE = 650;
export const LOW_INCOME = 25_000;
export const NOT_WORKING = new Set(['student', 'retired', 'other']);
export const REASONS: Band[] = [
  { key: 'lender_rejected', label: 'Rejected by the lender after applying' },
  { key: 'check_failed', label: 'Offer check failed or still running' },
  { key: 'already_registered', label: 'Already registered with the lender' },
  { key: 'low_score', label: `Low credit score (below ${LOW_SCORE})` },
  { key: 'low_income', label: 'Low income (below ₹25,000 a month)' },
  { key: 'not_working', label: 'Student, retired or homemaker' },
  { key: 'no_score', label: 'No credit history (no score)' },
  { key: 'lender_rules', label: 'Other lender rules' },
];
/** A person a lender would usually look at: score 650+, income ₹25,000+ a month, and working. */
export function loanReady(p: Pick<LeadPerson, 'score' | 'income' | 'employment'>): boolean {
  return p.score != null && p.score >= LOW_SCORE && p.income != null && p.income >= LOW_INCOME && !(p.employment && NOT_WORKING.has(p.employment));
}

/** The main reason one person got no offer, first match wins. */
export function noOfferReason(p: Pick<LeadPerson, 'status' | 'score' | 'income' | 'employment' | 'prequalifyReason'>): string {
  if (p.status === 'lender_rejected') return 'lender_rejected';
  if (p.status === 'offers_failed' || p.status === 'checking_offers') return 'check_failed';
  if (p.prequalifyReason === 'duplicate') return 'already_registered';
  if (p.score != null && p.score > 0 && p.score < LOW_SCORE) return 'low_score';
  if (p.income != null && p.income > 0 && p.income < LOW_INCOME) return 'low_income';
  if (p.employment && NOT_WORKING.has(p.employment)) return 'not_working';
  if (p.score == null || p.score <= 0) return 'no_score';
  return 'lender_rules';
}

const pct = (n: number, of: number) => (of > 0 ? Math.min(100, Math.round((n / of) * 1000) / 10) : 0);

export interface BandRow { key: string; label: string; people: number; peoplePct: number; applied: number; offer: number; noOffer: number; offerRate: number }
function bandRows(people: LeadPerson[], bands: Band[], of: (p: LeadPerson) => string): BandRow[] {
  return bands.map((b) => {
    const in_ = people.filter((p) => of(p) === b.key);
    const applied = in_.filter((p) => outcomeOf(p.status) !== 'not_applied');
    const offer = applied.filter((p) => outcomeOf(p.status) === 'offer').length;
    return {
      key: b.key, label: b.label, people: in_.length, peoplePct: pct(in_.length, people.length),
      applied: applied.length, offer, noOffer: applied.filter((p) => outcomeOf(p.status) === 'no_offer').length, offerRate: pct(offer, applied.length),
    };
  });
}

export function buildLeadQuality(people: LeadPerson[], now: Date) {
  const applied = people.filter((p) => outcomeOf(p.status) !== 'not_applied');
  const offer = applied.filter((p) => outcomeOf(p.status) === 'offer').length;
  const noOfferPeople = applied.filter((p) => outcomeOf(p.status) === 'no_offer');
  const reasonCount = new Map<string, number>();
  for (const p of noOfferPeople) { const k = noOfferReason(p); reasonCount.set(k, (reasonCount.get(k) ?? 0) + 1); }
  const reasons = REASONS.map((r) => ({ ...r, people: reasonCount.get(r.key) ?? 0, pct: pct(reasonCount.get(r.key) ?? 0, noOfferPeople.length) }));
  const weak = noOfferPeople.filter((p) => ['low_score', 'low_income', 'not_working', 'no_score'].includes(noOfferReason(p))).length;

  const states = new Map<string, number>();
  for (const p of people) { const s = p.state?.trim(); if (s) states.set(s, (states.get(s) ?? 0) + 1); }
  const topStates = [...states.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
    .map(([s]) => ({ key: s, label: s.replace(/\b\w/g, (c) => c.toUpperCase()) }));
  const stateKey = (p: LeadPerson) => (p.state && topStates.some((t) => t.key === p.state!.trim()) ? p.state.trim() : '__other');

  return {
    totals: {
      people: people.length, applied: applied.length, appliedPct: pct(applied.length, people.length),
      offer, offerPct: pct(offer, applied.length), noOffer: noOfferPeople.length, noOfferPct: pct(noOfferPeople.length, applied.length),
      pending: applied.length - offer - noOfferPeople.length,
      withScore: people.filter((p) => scoreBand(p.score) !== 'none').length,
      lowScore: people.filter((p) => ['lt600', '600'].includes(scoreBand(p.score))).length,
      loanReady: people.filter(loanReady).length,
      loanReadyPct: pct(people.filter(loanReady).length, people.length),
    },
    headline: noOfferPeople.length
      ? `${pct(weak, noOfferPeople.length)}% of the people with no offer had a low credit score, no credit history, a low income, or were a student, retired or homemaker.`
      : null,
    score: bandRows(people, SCORE_BANDS, (p) => scoreBand(p.score)),
    income: bandRows(people, INCOME_BANDS, (p) => incomeBand(p.income)),
    job: bandRows(people, JOB_BANDS, (p) => jobBand(p.employment)),
    age: bandRows(people, AGE_BANDS, (p) => ageBand(p.dob, now)),
    state: bandRows(people, [...topStates, { key: '__other', label: 'Other states / not known' }], stateKey),
    reasons,
  };
}
export type LeadQuality = ReturnType<typeof buildLeadQuality>;
