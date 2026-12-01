// Pure helpers for the "Installs from our links" list on the App Downloads page: plain-English
// wording and the reasons a row's actions are switched off. The page's filters and numbers are in downloads.ts. No React and no
// network, so every rule here is covered by installs.test.ts.

import { inr } from './format';

/* ───────────────────────────── API shapes ───────────────────────────── */

export type Confidence = 'confirmed' | 'probable' | 'none';
export type SentByType = 'admin' | 'reminder' | 'lender_reminder' | 'website' | 'campaign' | 'organic' | 'unknown';
export type SentVia = 'whatsapp' | 'sms' | 'call' | 'push' | 'website';

export interface InstallContext {
  name: string | null;
  phone: string | null;
  amountRupees: number | null;
  product: string | null;
  stageWhenSent: string | null;
  sentVia: SentVia | null;
  sentAt: string | null;
  sentBy: { type: SentByType; label: string };
  origin: 'install_link' | 'journey_reminder' | 'lender_nudge' | 'lead' | 'campaign' | null;
}

export interface InstallRow {
  id: string;
  installedAt: string;
  platform: string;
  source: string;
  campaignId: string | null;
  matchMethod: string | null;
  confidence: Confidence;
  customer: { id: string; userId: string | null; name: string | null; phone: string | null; stage: string; stageLabel: string } | null;
  context: InstallContext | null;
  signedIn: boolean;
  /** The person's latest loan application, resolved live. Null when they never started one. */
  application: { status: string; offerCount: number } | null;
  /** The most recent time we reached this person on any channel. Null when never contacted. */
  lastContact: { at: string; channel: string } | null;
}

export const SENT_BY_LABELS: Record<SentByType, string> = {
  admin: 'An admin',
  reminder: 'Automatic reminder',
  lender_reminder: 'Lender reminder',
  website: 'Website',
  campaign: 'Campaign',
  organic: 'No link details',
  unknown: 'Not recorded',
};

export function sentByLabel(type: string): string {
  return SENT_BY_LABELS[type as SentByType] ?? 'Not recorded';
}

export function platformLabel(p: string): string {
  return p === 'ios' ? 'iPhone' : p === 'android' ? 'Android' : p ? p.charAt(0).toUpperCase() + p.slice(1) : 'Unknown';
}

export function channelLabel(c: string | null | undefined): string {
  switch (c) {
    case 'whatsapp': return 'WhatsApp';
    case 'sms': return 'SMS';
    case 'call': return 'Call';
    case 'push': return 'Push notification';
    case 'website': return 'Website';
    default: return '';
  }
}

/* ───────────────────────────── row wording ───────────────────────────── */

/** "Asked for ₹5,00,000 Personal Loan", or a plain statement that nothing came with the link. */
export function loanDetailsText(c: InstallContext | null): string {
  if (!c) return 'No details were sent';
  const amount = c.amountRupees != null && c.amountRupees > 0 ? inr(c.amountRupees) : null;
  const product = c.product || null;
  if (amount && product) return `Asked for ${amount} ${product}`;
  if (amount) return `Asked for ${amount}`;
  if (product) return `Interested in ${product}`;
  return 'No details were sent';
}

export const hasLoanDetails = (c: InstallContext | null): boolean => loanDetailsText(c) !== 'No details were sent';

/**
 * "From Instagram ads": an install that came from an ad or a campaign and carried no loan details. Ads send nothing but
 * the platform (server attribution.ts adCampaignFromReferrer), so this is what the row can say about them. Null otherwise.
 */
export function campaignSourceText(c: InstallContext | null): string | null {
  if (!c || c.sentBy.type !== 'campaign' || hasLoanDetails(c)) return null;
  return `From ${c.sentBy.label}`;
}

/**
 * Who sent the link and how. `recorded` is false when nothing is known, so the
 * row can say so in one fixed sentence rather than guessing.
 */
export function linkSentText(c: InstallContext | null): { text: string; recorded: boolean } {
  if (!c || c.sentBy.type === 'organic') return { text: 'Link source not recorded', recorded: false };
  const via = channelLabel(c.sentVia);
  const label = c.sentBy.label;
  if (c.sentBy.type === 'unknown' && !via) return { text: 'Link source not recorded', recorded: false };
  if (c.sentBy.type === 'admin') return { text: via ? `${via} by ${label}` : `Sent by ${label}`, recorded: true };
  return { text: via ? `${via} from ${label}` : label, recorded: true };
}

/** The "Was at X when sent" muted line, only when it differs from where they are now. */
export function stageWhenSentNote(c: InstallContext | null, currentStage: string | null | undefined, stageName: (key: string) => string): string | null {
  const was = c?.stageWhenSent;
  if (!was || !currentStage || was === currentStage) return null;
  return `Was at ${stageName(was)} when sent`;
}

/** Plain words for how the install was tied to a link, and so how far to trust it. */
export function matchedByText(matchMethod: string | null | undefined, signedIn: boolean): string {
  switch (matchMethod) {
    case 'play_referrer': return 'Matched by the link the customer tapped (Google Play)';
    case 'clipboard': return 'Matched by the link the customer tapped (iPhone)';
    case 'ip_window': return 'Probable match only: same network shortly after a link was opened';
    default: return signedIn ? 'Matched when the customer signed in. No link click was recorded' : 'Not matched to a link or a customer';
  }
}

/** Stages after which there is nothing left to follow up on. */
export const FINISHED_STAGES = ['disbursed', 'rejected', 'lost'];

/**
 * Why the follow-up buttons are off for this row, or null when they may be used.
 * The server refuses a probable match too; this just says so before the click.
 */
export function followUpDisabledReason(row: Pick<InstallRow, 'customer' | 'confidence'>): string | null {
  if (!row.customer) return 'Not matched to a customer';
  if (row.confidence === 'probable') return 'Probable match only. Confirm the customer before messaging.';
  if (!row.customer.phone) return 'No phone number';
  if (FINISHED_STAGES.includes(row.customer.stage)) return 'Finished the journey';
  return null;
}
