/**
 * The registry of every timing and limit an admin can change (Admin → Timings), and how the server reads them.
 *
 * Precedence for one setting: an admin override saved in the database → the environment variable that used to
 * control it → the built-in default. So nothing changes until someone edits a value, and a deployment that already
 * set an env var keeps working exactly as before.
 *
 * Reads are synchronous and served from an in-memory copy (timingsStore.ts refreshes it from the database every
 * 30 s and right after a save), because many callers need the value inside loops or at import time. Read these
 * settings ONLY through `timing.*` — never `process.env` — or the admin page would silently stop controlling them.
 *
 * This file is pure (no database, no network) so the rules are unit-tested: timings.test.ts.
 */

import { STAGE_LABELS, STAGE_SCHEDULE_STAGES, stageScheduleKey, type SharedSchedule } from './stageSchedules.js';

export type TimingGroup = 'install' | 'hours' | 'calls' | 'auth' | 'tracking' | 'website' | 'stage' | 'limits';
export type TimingUnit = 'seconds' | 'minutes' | 'hours' | 'days' | 'count' | 'minuteOfDay' | 'none';

export interface ScheduleRow {
  /** 'call' (a Ruby call) only in a drop-off STAGE timeline (`ScheduleDef.timeline`). */
  channel: 'sms' | 'whatsapp' | 'call';
  /** Minutes after the visitor dropped off; with `atClock`, day × 1440 + minute of the India day (day 1 at 11:00 = 1440 + 660). */
  afterMinutes: number;
  /** Timeline rows only: a set clock time on a later India day ("day 3 at 7 PM"), not a delay after they stopped. */
  atClock?: boolean;
}

interface Base {
  key: string;
  group: TimingGroup;
  label: string;
  help: string;
  /** The environment variable that controlled this before the admin page existed (still honoured as the fallback). */
  env?: string;
  /** Shown as a warning in the admin next to the field. */
  warn?: string;
}
export interface NumberDef extends Base {
  kind: 'number';
  unit: Exclude<TimingUnit, 'minuteOfDay' | 'none'>;
  def: number;
  min: number;
  max: number;
  /** Turns the raw env text into this setting's unit (default: Number(raw)). */
  fromEnv?: (raw: string) => number | undefined;
}
export interface MinuteOfDayDef extends Base {
  kind: 'minuteOfDay';
  unit: 'minuteOfDay';
  def: number;
  min: 0;
  max: 1439;
}
export interface BoolDef extends Base {
  kind: 'boolean';
  unit: 'none';
  def: boolean;
}
export interface ScheduleDef extends Base {
  kind: 'schedule';
  unit: 'minutes';
  def: ScheduleRow[];
  maxRows: number;
  maxMinutes: number;
  /** A drop-off stage's own timeline: rows may be calls and may be set clock times on a later day. */
  timeline?: boolean;
}
export interface PhonesDef extends Base {
  kind: 'phones';
  unit: 'none';
  def: string[];
  maxItems: number;
}
export type TimingDef = NumberDef | MinuteOfDayDef | BoolDef | ScheduleDef | PhonesDef;
export type TimingValue = number | boolean | ScheduleRow[] | string[];

/**
 * Lean default for someone who left the website: 5 messages over a week, alternating channels, the longest gaps last
 * (10 min, 4 h, 1 day, 3 days, 7 days). Never more than two on the first day, never two close together. The first
 * version was 20 messages (SMS then WhatsApp 30 min later, every day for a week), which is far more contact than a
 * "come back to the app" nudge justifies (TRAI/DLT and DPDP both expect contact to be proportionate to the purpose).
 */
export const DEFAULT_SCHEDULE: readonly ScheduleRow[] = Object.freeze([
  { channel: 'whatsapp', afterMinutes: 10 },
  { channel: 'sms', afterMinutes: 4 * 60 },
  { channel: 'whatsapp', afterMinutes: 24 * 60 },
  { channel: 'sms', afterMinutes: 3 * 24 * 60 },
  { channel: 'whatsapp', afterMinutes: 7 * 24 * 60 },
]);

/** Visitor who asked for an OTP but never entered it: a short sequence only (we cannot prove the number is theirs). */
export const DEFAULT_UNVERIFIED_SCHEDULE: readonly ScheduleRow[] = Object.freeze([
  { channel: 'whatsapp', afterMinutes: 10 },
  { channel: 'sms', afterMinutes: 24 * 60 },
]);

/** Someone who applied to a lender: two messages per lender (the second the next day). */
export const DEFAULT_APPLIED_SCHEDULE: readonly ScheduleRow[] = Object.freeze([
  { channel: 'whatsapp', afterMinutes: 10 },
  { channel: 'whatsapp', afterMinutes: 24 * 60 },
]);

/**
 * Someone who stopped at a step in the loan journey (website or app), owner 2026-12-02: one WhatsApp 1 day after they
 * stopped and one more on day 3 (each followed by its SMS), then one last SMS on day 7 if they still have not come back. No daily
 * 7 AM messages (`dropoff.dailyDays` is 0). Counted from the last action.
 */
export const DEFAULT_DROPOFF_SCHEDULE: readonly ScheduleRow[] = Object.freeze([
  { channel: 'whatsapp', afterMinutes: 1440 },
  { channel: 'whatsapp', afterMinutes: 4320 },
  { channel: 'sms', afterMinutes: 10080 },
]);

/** "900" or "15m" / "2h" / "7d" → minutes (the env format ACCESS_TTL has always used: seconds or a suffixed duration). */
function ttlToMinutes(raw: string): number | undefined {
  const m = raw.trim().match(/^(\d+)\s*([smhd]?)$/i);
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = (m[2] || 's').toLowerCase();
  const seconds = unit === 's' ? n : unit === 'm' ? n * 60 : unit === 'h' ? n * 3600 : n * 86_400;
  return Math.max(1, Math.round(seconds / 60));
}

const BASE_TIMINGS: readonly TimingDef[] = [
  /* ───────────── A. Website drop-off → install reminders ───────────── */
  {
    key: 'install.sendEnabled', group: 'install', kind: 'boolean', unit: 'none', def: false, env: 'INSTALL_REMINDER_SEND',
    label: 'Send the reminders for real',
    help: 'Off: the job only writes what it would send to the server log. On: real SMS and WhatsApp messages go out.',
    warn: 'Turning this on messages every website visitor who drops off, unless the test-number list below is filled in.',
  },
  {
    key: 'install.allowedNumbers', group: 'install', kind: 'phones', unit: 'none', def: [], maxItems: 200,
    label: 'Only these numbers (test list)',
    help: 'When this list has any numbers, ONLY they receive reminders. Leave it empty to send to everyone.',
  },
  {
    key: 'install.idleMinutes', group: 'install', kind: 'number', unit: 'minutes', def: 5, min: 1, max: 120,
    label: 'Counts as dropped off after',
    help: 'How long a visitor must be inactive on the website before the reminder schedule starts.',
  },
  {
    key: 'install.schedule', group: 'install', kind: 'schedule', unit: 'minutes', def: DEFAULT_SCHEDULE.map((r) => ({ ...r })), maxRows: 40, maxMinutes: 30 * 1440,
    label: 'Message schedule',
    help: 'Each message is one SMS or WhatsApp, sent a set time after the visitor leaves the website. Use Edit schedule to change, add or remove messages.',
  },
  {
    key: 'welcome.sendEnabled', group: 'install', kind: 'boolean', unit: 'none', def: false,
    label: 'Send the welcome WhatsApp after a website sign-in',
    help: 'Within a minute of a website visitor verifying their mobile number (once per number): thanks, and their own app link. Needs the "welcome" WhatsApp template approved (Configs → Voxvalley → welcomeWhatsapp). Uses the test-number list above.',
    warn: 'Turning this on messages every new website sign-in, unless the test-number list is filled in.',
  },
  {
    key: 'welcome.smsEnabled', group: 'install', kind: 'boolean', unit: 'none', def: false,
    label: 'Send the welcome SMS after OTP verification',
    help: 'Right after someone verifies their mobile number, once per number: in the app the "verify your PAN" SMS (no link), on the website the "continue in the app" SMS with their own link. Registered DLT texts, sender PTSLA. Uses the test-number list above.',
    warn: 'Turning this on texts every new sign-in, unless the test-number list is filled in.',
  },
  {
    key: 'welcome.oncePerNumber', group: 'install', kind: 'boolean', unit: 'none', def: true,
    label: 'Welcome WhatsApp / SMS only once per number, ever',
    help: 'On (default): someone who verifies again later never gets a second welcome. Off: a welcome goes after every OTP verification, at most once per number per India day.',
  },
  {
    key: 'install.verifiedEnabled', group: 'install', kind: 'boolean', unit: 'none', def: false, env: 'INSTALL_REMINDER_VERIFIED',
    label: 'Also send the old reminders to visitors who verified their number',
    help: 'Off (default): the website reminders only go to people who asked for an OTP and never entered it (Scenario 1). Verified visitors are covered by the scenario timelines instead. On: they also get the schedule above. Their personal app link is created either way.',
  },
  {
    key: 'install.unverifiedEnabled', group: 'install', kind: 'boolean', unit: 'none', def: true,
    label: 'Also remind people who asked for an OTP but never entered it',
    help: 'They have not proved the number is theirs, so this is a short sequence (below), on the website and in the app. Still needs "Send the reminders for real" to be on.',
  },
  {
    key: 'install.unverifiedOncePerNumber', group: 'install', kind: 'boolean', unit: 'none', def: true,
    label: '"OTP never entered" reminders only once per number, ever',
    help: 'On (default): a number that has ever had a website reminder is never sent these again. Off: every OTP request that is not entered starts them again, unless a reminder run is already going for that person.',
  },
  {
    key: 'install.unverifiedSchedule', group: 'install', kind: 'schedule', unit: 'minutes', def: DEFAULT_UNVERIFIED_SCHEDULE.map((r) => ({ ...r })), maxRows: 5, maxMinutes: 7 * 1440,
    label: 'Messages for an OTP that was never entered',
    help: 'Counted from when they stopped (about 5 minutes after asking for the code). Kept short on purpose: anyone can type any number into the box.',
  },
  {
    key: 'install.minGapMinutes', group: 'install', kind: 'number', unit: 'minutes', def: 30, min: 0, max: 1440,
    label: 'Minimum gap between two messages',
    help: 'Never send two reminders to the same person closer together than this, even if both are due.',
  },
  {
    key: 'install.maxLateHours', group: 'install', kind: 'number', unit: 'hours', def: 14, min: 0, max: 168,
    label: 'Skip a message that is this late',
    help: 'A step that could not go out on time (for example overnight quiet hours or an outage) is skipped, not sent, after this long. 0 = never skip: it goes as soon as it can, however late.',
  },
  {
    key: 'install.maxCycles', group: 'install', kind: 'number', unit: 'count', def: 2, min: 1, max: 10,
    label: 'Maximum runs per visitor',
    help: 'A visitor who keeps coming back and leaving restarts the schedule; this caps how many times.',
  },
  {
    key: 'install.recheckMinutes', group: 'install', kind: 'number', unit: 'minutes', def: 15, min: 1, max: 240,
    label: 'Re-check a held message after',
    help: 'How soon to look again at a message that is due but held back (for example outside calling hours).',
  },
  {
    key: 'install.jobEveryMinutes', group: 'install', kind: 'number', unit: 'minutes', def: 1, min: 1, max: 60,
    label: 'Reminder job runs every',
    help: 'How often the server checks for reminders that are due. Larger = less load, but messages can be up to this late.',
  },
  {
    key: 'install.resumeMaxAgeDays', group: 'install', kind: 'number', unit: 'days', def: 14, min: 1, max: 90, env: 'JOURNEY_RESUME_MAX_AGE_DAYS',
    label: 'A saved website visit can resume for',
    help: 'After this many days the app no longer offers to continue where the visitor left off.',
  },
  /* ── After they apply to a lender: "you applied with <lender>, install the app to track it" (lib/lenderNudge.ts) ── */
  {
    key: 'applied.sendEnabled', group: 'install', kind: 'boolean', unit: 'none', def: false,
    label: 'Send the "you applied" messages for real',
    help: 'Off: the job only writes what it would send to the server log. On: real WhatsApp and SMS go out, one sequence per lender the person applied to. Has its own switch because it needs its own approved templates.',
    warn: 'Turning this on messages everyone who applies to a lender and has not installed the app, unless the test-number list above is filled in.',
  },
  {
    key: 'applied.schedule', group: 'install', kind: 'schedule', unit: 'minutes',
    def: DEFAULT_APPLIED_SCHEDULE.map((r) => ({ ...r })),
    maxRows: 20, maxMinutes: 14 * 1440,
    label: 'Messages after applying to a lender',
    help: 'Sent a set time after they applied to that lender. Each lender gets its own sequence, so someone who applies to three lenders gets three sequences, spaced by the gap below.',
  },
  {
    key: 'applied.minGapMinutes', group: 'install', kind: 'number', unit: 'minutes', def: 60, min: 0, max: 1440,
    label: 'Gap between different lenders\' messages',
    help: 'If someone applied to several lenders, a message about the next lender waits until this long after the previous lender\'s message. One lender\'s own messages follow the schedule above.',
  },
  {
    key: 'applied.maxLateHours', group: 'install', kind: 'number', unit: 'hours', def: 12, min: 0, max: 168,
    label: 'Skip an applied message that is this late',
    help: 'A message that could not go out on time (quiet hours, an outage, waiting behind the gap) is skipped, not sent, after this long. 0 = never skip: it goes as soon as it can, however late.',
  },
  {
    key: 'applied.maxAgeHours', group: 'install', kind: 'number', unit: 'hours', def: 24, min: 1, max: 168,
    label: 'Only for applications made in the last',
    help: 'Older applications are never nudged, so switching this on does not message everyone who applied in the past.',
  },
  /* ── Stopped at a step (website or app): "you dropped at <step>" (lib/appDropoff.ts, docs/APP_DROPOFF_PLAN.md) ── */
  {
    key: 'dropoff.sendEnabled', group: 'install', kind: 'boolean', unit: 'none', def: false,
    label: 'Send the "you dropped at a step" messages for real',
    help: 'Off: the job only records what it would send (see Admin → Drop-offs once built, or the server log). On: real WhatsApp and SMS go out. Needs the four message templates registered and approved first.',
    warn: 'Turning this on messages everyone who stops at a step, unless the test-number list above is filled in.',
  },
  {
    key: 'dropoff.schedule', group: 'install', kind: 'schedule', unit: 'minutes',
    def: DEFAULT_DROPOFF_SCHEDULE.map((r) => ({ ...r })),
    maxRows: 10, maxMinutes: 14 * 1440,
    label: 'Messages after someone stops',
    help: 'Counted from their LAST action on the website or in the app (the first row is how long after they stop the first message goes; 30 = half an hour). Any new action resets the clock. After these rows, the daily reminders below take over. Quiet hours and the minimum gap still apply.',
  },
  {
    key: 'dropoff.idleMinutes', group: 'install', kind: 'number', unit: 'minutes', def: 5, min: 1, max: 120,
    label: 'Counts as stopped after',
    help: 'How long with no action before we treat the person as having stopped. The messages are still timed from the last action itself.',
  },
  {
    key: 'dropoff.dailyAt', group: 'install', kind: 'minuteOfDay', unit: 'minuteOfDay', def: 420, min: 0, max: 1439,
    label: 'Daily reminder time (India time)',
    help: 'After the messages above, one WhatsApp reminder at this time each day while the person still has not done anything. Default 7:00am.',
  },
  {
    key: 'dropoff.dailyDays', group: 'install', kind: 'number', unit: 'days', def: 0, min: 0, max: 30,
    label: 'Daily reminders for',
    help: 'How many days the daily reminder continues. 0 = none. Any action from the person ends the run at once.',
  },
  {
    key: 'dropoff.minGapMinutes', group: 'install', kind: 'number', unit: 'minutes', def: 30, min: 0, max: 1440,
    label: 'Minimum gap between two drop-off messages',
    help: 'A message that would follow the previous one by less than this waits.',
  },
  {
    key: 'dropoff.maxLateHours', group: 'install', kind: 'number', unit: 'hours', def: 12, min: 0, max: 168,
    label: 'Skip a drop-off message that is this late',
    help: 'A message that could not go out on time (quiet hours, an outage) is skipped, not sent, after this long. 0 = never skip: it goes as soon as it can, however late.',
  },
  {
    key: 'dropoff.maxAgeHours', group: 'install', kind: 'number', unit: 'hours', def: 24, min: 1, max: 168,
    label: 'Only for people whose last action was in the last',
    help: 'Older drop-offs are never messaged, so switching this on does not message everyone who stopped in the past.',
  },
  /* ── Drop-off: the Ello agent rings someone whose offers lookup found none (lib/noOffersCall.ts) ── */
  {
    key: 'dropoff.noOffersCallEnabled', group: 'calls', kind: 'boolean', unit: 'none', def: false,
    label: 'Call people who got no offers',
    help: 'Off: the job only records that it WOULD call. On: the Ello agent rings a person whose offers lookup found none, once, after the wait below. It also needs the master call switch ("calls.nudgeEnabled") and it respects the call test-number list.',
    warn: 'Turning this on rings real customers. Only do it once the Ello agent prompt has the "no offers" section and the call test-number list is set for the first run.',
  },
  {
    key: 'dropoff.smsFallbackEnabled', group: 'install', kind: 'boolean', unit: 'none', def: true,
    label: 'Send every drop-off WhatsApp also as an SMS',
    help: 'Each drop-off WhatsApp is followed, after the gap below, by the same step as an SMS (registered texts: "verify your PAN" for an app user before PAN, otherwise the link text naming the step). Same touch, not counted twice. Needs drop-off sending on.',
  },
  {
    key: 'dropoff.smsOnlyIfUndelivered', group: 'install', kind: 'boolean', unit: 'none', def: false,
    label: 'Only send that SMS when the WhatsApp was not delivered',
    help: 'Off (default): WhatsApp and SMS both go, with the gap below between them. On: the SMS goes only if the WhatsApp is not reported delivered within the gap.',
  },
  {
    key: 'dropoff.smsFallbackMinutes', group: 'install', kind: 'number', unit: 'minutes', def: 180, min: 2, max: 240,
    label: 'Gap between the WhatsApp and its SMS',
    help: 'How long after each drop-off WhatsApp its SMS goes. If they come back or move on in between, the SMS is not sent.',
  },
  {
    key: 'dropoff.missedNoteEnabled', group: 'calls', kind: 'boolean', unit: 'none', def: false,
    label: 'Send a "Sorry we missed you" WhatsApp after an unanswered call',
    help: 'Off (owner, 2026-12-02): nothing is sent after a missed call. On: one WhatsApp with the app link after a stage-timeline or no-offers call that was not answered.',
  },
  {
    key: 'dropoff.missedNoteMinutes', group: 'calls', kind: 'number', unit: 'minutes', def: 5, min: 1, max: 240,
    label: '"Sorry we missed you" WhatsApp after an unanswered call',
    help: 'When a call from a stage timeline is not answered, one WhatsApp with the app link goes this long after the call ended (same template as the welcome). Part of the call, so it does not count towards the touch limits. Needs drop-off sending on.',
  },
  {
    key: 'calls.linkWhatsappDelayMinutes', group: 'calls', kind: 'number', unit: 'minutes', def: 5, min: 0, max: 120,
    label: 'App link on WhatsApp after the SMS, when asked on a call',
    help: 'When the customer asks for the app link on a call, the SMS goes at once and the same link on WhatsApp this long after it. 0 = both at once.',
  },
  {
    key: 'dropoff.noOffersCallDelayMinutes', group: 'calls', kind: 'number', unit: 'minutes', def: 2, min: 1, max: 1440,
    label: 'Wait before the no-offers call',
    help: 'Counted from when they got no offers. The default (45) lets the WhatsApp message (first one at 30 minutes) land first. Calling hours and the quiet gap after a message still apply.',
  },
  {
    key: 'website.pingEverySeconds', group: 'website', kind: 'number', unit: 'seconds', def: 60, min: 15, max: 900,
    label: 'Website "still here" signal every',
    help: 'How often the open website tells us the visitor is still active. Must be well under the idle time above.',
  },
  {
    key: 'calling.windowStart', group: 'hours', kind: 'minuteOfDay', unit: 'minuteOfDay', def: 540, min: 0, max: 1439, env: 'LEAD_CALL_WINDOW_START',
    label: 'Calling hours start',
    help: 'Reminders, nudges and calls go out only between the start and end time (India time). Shared by every automatic message and call.',
    warn: 'Telecom rules limit promotional calls and messages to 9am–9pm.',
  },
  {
    key: 'calling.windowEnd', group: 'hours', kind: 'minuteOfDay', unit: 'minuteOfDay', def: 1260, min: 0, max: 1439, env: 'LEAD_CALL_WINDOW_END',
    label: 'Calling hours end',
    help: 'See "Calling hours start". Set start 00:00 and end 23:59 to turn the window off.',
  },

  /* ───────────── B2. Lender status polling ───────────── */
  {
    key: 'status.pollEveryMinutes', group: 'hours', kind: 'number', unit: 'minutes', def: 120, min: 30, max: 720, env: 'STATUS_POLL_MINUTES',
    label: 'Status poll interval',
    help: 'How often the backend pulls each in-progress loan application’s latest status from the lender. Default: every 2 hours.',
  },
  {
    key: 'status.windowStart', group: 'hours', kind: 'minuteOfDay', unit: 'minuteOfDay', def: 540, min: 0, max: 1439, env: 'STATUS_POLL_WINDOW_START',
    label: 'Status poll hours start',
    help: 'Automatic status polling runs only between this time and the end time (India time). Default 9:00am.',
  },
  {
    key: 'status.windowEnd', group: 'hours', kind: 'minuteOfDay', unit: 'minuteOfDay', def: 1140, min: 0, max: 1439, env: 'STATUS_POLL_WINDOW_END',
    label: 'Status poll hours end',
    help: 'See "Status poll hours start". Default 7:00pm; polling is skipped overnight.',
  },

  /* ───────────── B4. Per-person limits that used to be env variables / code constants (owner, 2026-11-03) ───────────── */
  {
    key: 'calls.leadAutocallEnabled', group: 'calls', kind: 'boolean', unit: 'none', def: true, env: 'LEAD_AUTOCALL_ENABLED',
    label: 'Call website enquiries automatically',
    help: 'Off: nobody is called after a website enquiry. On: every verified enquiry is called once after the wait below.',
  },
  {
    key: 'limits.phoneCooldownHours', group: 'limits', kind: 'number', unit: 'hours', def: 24, min: 0, max: 168, env: 'LEAD_CALL_PHONE_COOLDOWN_HOURS',
    label: 'Gap between two automatic calls to one number',
    help: 'Whatever job wants to call, a number that was dialled within this many hours is skipped. Shared by every automatic call. 0 = no gap (testing only).',
  },
  {
    key: 'limits.inactiveCallsPerPerson', group: 'limits', kind: 'number', unit: 'count', def: 3, min: 0, max: 30,
    label: 'Drop-off (evening) calls per person, per journey',
    help: 'Counted since they reached the step they stopped at; coming back and stopping again starts a new count. Keeps "for how many days" from meaning one call every day for a month. 0 = no cap.',
  },
  {
    key: 'limits.stallCallsPerPerson', group: 'limits', kind: 'number', unit: 'count', def: 2, min: 0, max: 20, env: 'STALL_CALL_MAX_PER_CUSTOMER',
    label: '"Stuck on a step" calls per person, ever',
    help: 'Across all the CALL rules. Someone who ignores this many does not want another. 0 = no limit.',
  },
  {
    key: 'limits.noOffersCallsPerPerson', group: 'limits', kind: 'number', unit: 'count', def: 0, min: 0, max: 10,
    label: '"No offers" calls per person, ever',
    help: 'Every empty eligibility result gets its call at once. 0 (the default) = no lifetime limit; a number caps calls per person.',
  },
  {
    key: 'limits.dropoffRerunDays', group: 'limits', kind: 'number', unit: 'days', def: 14, min: 0, max: 90,
    label: 'Same stopped-at step not messaged again within',
    help: 'After a WhatsApp journey for one step ends (finished, or they moved on), the same step does not start a new journey for this many days. Coming back and stopping again is always a new journey. 0 = no wait.',
  },
  {
    key: 'limits.touchesPerDay', group: 'limits', kind: 'number', unit: 'count', def: 2, min: 0, max: 20,
    label: 'Touches per person per day (all channels)',
    help: 'Scheduled WhatsApp, SMS and calls together, per India day. A touch that would go over is skipped. Not counted: the recap after a call, the "sorry we missed you" note, a link the customer asked for. 0 = no limit.',
  },
  {
    key: 'limits.touchesPerWeek', group: 'limits', kind: 'number', unit: 'count', def: 6, min: 0, max: 50,
    label: 'Touches per person per 7 days (all channels)',
    help: 'Same counting as the daily limit, over the last 7 days. 0 = no limit.',
  },
  {
    key: 'limits.noCallAndMessageSameDay', group: 'limits', kind: 'boolean', unit: 'none', def: true,
    label: 'Never a call and a new message on the same day',
    help: 'On: if we already called someone today, no new WhatsApp/SMS goes to them today, and the other way round. The "sorry we missed you" note after an unanswered call is part of the call, so it is allowed.',
  },
  {
    key: 'limits.stallWhatsappCooldownHours', group: 'limits', kind: 'number', unit: 'hours', def: 24, min: 0, max: 168, env: 'STALL_WA_COOLDOWN_HOURS',
    label: 'Stuck-stage WhatsApp: one per person per',
    help: 'Across all the WHATSAPP rules (Stage outreach).',
  },
  {
    key: 'limits.stallWhatsappPerPerson', group: 'limits', kind: 'number', unit: 'count', def: 3, min: 0, max: 20, env: 'STALL_WA_MAX_PER_CUSTOMER',
    label: 'Stuck-stage WhatsApp per person, ever',
    help: '0 = no limit.',
  },
  {
    key: 'limits.stallWhatsappMaxAgeHours', group: 'limits', kind: 'number', unit: 'hours', def: 24, min: 1, max: 168, env: 'STALL_WA_MAX_AGE_HOURS',
    label: 'Stuck-stage WhatsApp only for stalls newer than',
    help: 'Switching a rule on never messages the backlog: only people who stalled within this many hours.',
  },
  {
    key: 'limits.stallSmsCooldownHours', group: 'limits', kind: 'number', unit: 'hours', def: 24, min: 0, max: 168, env: 'STALL_SMS_COOLDOWN_HOURS',
    label: 'Stuck-stage SMS: one per person per',
    help: 'Across all the SMS rules (Stage outreach).',
  },
  {
    key: 'limits.stallSmsPerPerson', group: 'limits', kind: 'number', unit: 'count', def: 3, min: 0, max: 20, env: 'STALL_SMS_MAX_PER_CUSTOMER',
    label: 'Stuck-stage SMS per person, ever',
    help: '0 = no limit.',
  },
  {
    key: 'limits.stallSmsMaxAgeHours', group: 'limits', kind: 'number', unit: 'hours', def: 24, min: 1, max: 168, env: 'STALL_SMS_MAX_AGE_HOURS',
    label: 'Stuck-stage SMS only for stalls newer than',
    help: 'Same rule as for WhatsApp.',
  },
  {
    key: 'limits.stallPushMaxAgeHours', group: 'limits', kind: 'number', unit: 'hours', def: 24, min: 1, max: 168,
    label: 'Stuck-stage push only for stalls newer than',
    help: 'Automatic Upshot pushes go only to people who got stuck within this many hours, and a queued push older than this is never sent.',
  },
  /* WhatsApp pacing (lib/sendRate.ts). Vox allows 2,500 sends a minute; we stay well under it. */
  {
    key: 'limits.whatsappPerMinute', group: 'limits', kind: 'number', unit: 'count', def: 1000, min: 1, max: 2500,
    label: 'WhatsApp messages sent per minute, at most',
    help: 'Vox allows 2,500 a minute. Messages over this wait a few seconds for the next free slot; none are dropped.',
  },
  {
    key: 'limits.whatsappParallel', group: 'limits', kind: 'number', unit: 'count', def: 10, min: 1, max: 50,
    label: 'WhatsApp messages sent at the same time',
    help: 'How many drop-off messages are worked at once. 10 at once reaches about 1,000 a minute.',
  },

  /* ───────────── C. Website enquiry → automatic call (lib/leadCaller.ts) ───────────── */
  {
    key: 'calls.leadFollowupMinutes', group: 'calls', kind: 'number', unit: 'minutes', def: 60, min: 5, max: 1440, env: 'LEAD_CALL_DECLINE_DELAY_MINUTES',
    label: 'Call a website enquiry after',
    help: 'How long after someone verifies their number on the website enquiry form before the Ello agent calls them. There is no "call me" pop-up any more: every verified enquiry is called automatically, once.',
  },
  {
    key: 'calls.maxPerHour', group: 'calls', kind: 'number', unit: 'count', def: 60, min: 1, max: 600, env: 'LEAD_CALL_MAX_PER_HOUR',
    label: 'Maximum calls per hour (spend limit)',
    help: 'A safety ceiling across all automatic calls. Reaching it holds new calls and raises an alert.',
    warn: 'Every call costs money; raise this carefully.',
  },
  {
    key: 'calls.perScan', group: 'calls', kind: 'number', unit: 'count', def: 25, min: 1, max: 200,
    label: 'Calls started per minute at most',
    help: 'Stops one bad batch from dialling a whole table at once.',
  },
  {
    key: 'calls.nudgeEnabled', group: 'calls', kind: 'boolean', unit: 'none', def: false, env: 'CALLS_NUDGE_ENABLED',
    label: 'Outbound nudge/status calls enabled',
    help: 'Master switch for automatic drop-off (stuck-stage) calls and the daily status call. Off by default — nothing is dialled until this is on.',
    warn: 'Turning this on lets the system ring real customers. Keep a test-number list set while testing.',
  },
  {
    key: 'calls.allowedNumbers', group: 'calls', kind: 'phones', unit: 'none', def: [], maxItems: 200,
    label: 'Call test-number allowlist',
    help: 'When set, automatic calls (drop-off + daily status) only ring these numbers; everyone else is skipped. Leave empty to call all eligible customers.',
  },
  {
    key: 'calls.stallMinStuckMinutes', group: 'calls', kind: 'number', unit: 'minutes', def: 30, min: 0, max: 1440,
    label: 'Call someone who stopped only after at least',
    help: 'A "stuck on a step" call is never placed sooner than this after the person stopped, whatever the rule\'s own wait says (a rule with a longer wait still waits longer). 30 = the agent asks "why did you stop, is there any issue?" half an hour after they left, on the website or in the app.',
  },
  {
    key: 'calls.stallMaxStuckHours', group: 'calls', kind: 'number', unit: 'hours', def: 24, min: 3, max: 168,
    label: 'Do not call someone who stopped more than this long ago',
    help: 'Switching a call rule on never rings people who stopped days ago: only those who stopped within this many hours.',
  },
  {
    key: 'calls.stallDailyLimit', group: 'calls', kind: 'number', unit: 'count', def: 3, min: 0, max: 500,
    label: 'Most "stuck on a step" calls per day',
    help: 'Across all call rules, at most this many such calls are placed each day (India time). The newest drop-offs go first. 0 = no limit. Keep it at 2-3 while testing.',
  },
  /* ── Drop-off call at a fixed evening time on the days after someone stops (lib/inactiveCall.ts) ── */
  {
    key: 'calls.inactiveEnabled', group: 'calls', kind: 'boolean', unit: 'none', def: false,
    label: 'Call people who stopped, on the following evenings',
    help: 'Off: nothing is dialled or recorded. On: someone with an unfinished loan journey who has done nothing since they stopped gets a call from the Ello agent at the time below on each of the next days ("you left this yesterday, is anything wrong?"). Stops the moment they do anything. Also needs the master call switch and respects the call test-number list, calling hours and the quiet gap after a message.',
    warn: 'Rings real customers. Test on your own number first.',
  },
  {
    key: 'calls.inactiveCallAt', group: 'calls', kind: 'minuteOfDay', unit: 'minuteOfDay', def: 1200, min: 0, max: 1439,
    label: 'Call at (India time)',
    help: 'Default 8:00pm. Must be inside calling hours or the call is never placed.',
  },
  {
    key: 'calls.inactiveDays', group: 'calls', kind: 'number', unit: 'days', def: 3, min: 1, max: 30,
    label: 'For how many days',
    help: 'One call on each of this many days after the day they stopped (3 = tomorrow, the day after, and the day after that).',
  },
  {
    key: 'calls.inactiveSameDay', group: 'calls', kind: 'boolean', unit: 'none', def: false,
    label: 'Also call people who stopped today',
    help: 'Off: the first call is the day after they stopped. On: someone who stopped TODAY is also called at the call time, once they have been idle for at least "Call someone who stopped only after at least" (the stuck-step minimum).',
  },
  {
    key: 'calls.inactiveDailyLimit', group: 'calls', kind: 'number', unit: 'count', def: 50, min: 0, max: 1000,
    label: 'Most drop-off calls per day',
    help: 'Across everyone, per India day. The people who stopped longest ago go first. 0 = no limit.',
  },
  {
    key: 'calls.statusDailyEnabled', group: 'calls', kind: 'boolean', unit: 'none', def: false, env: 'CALLS_STATUS_DAILY_ENABLED',
    label: 'Daily status call enabled',
    help: 'Calls each eligible customer once a day with their current status. Also gated by the master switch and the test-number allowlist above.',
    warn: 'A daily call to every customer is a lot of calls and spend; keep the test-number list set until proven.',
  },
  {
    key: 'calls.quietAfterMessageMinutes', group: 'calls', kind: 'number', unit: 'minutes', def: 15, min: 0, max: 720, env: 'CALLS_QUIET_AFTER_MESSAGE_MIN',
    label: 'Quiet gap after a message before a call',
    help: 'A drop-off call waits at least this long after the last push / SMS / WhatsApp nudge to the same customer, so the channels do not all land at once. The call simply retries on the next tick until the gap has passed. 0 disables the gap.',
  },

  /* ───────────── E. Login and sessions ───────────── */
  {
    key: 'auth.otpValidityMinutes', group: 'auth', kind: 'number', unit: 'minutes', def: 5, min: 1, max: 15,
    label: 'OTP is valid for',
    help: 'How long a one-time code works after it is sent.',
    warn: 'The OTP text message tells people a validity time; keep the two in step.',
  },
  {
    key: 'auth.otpResendWindowMinutes', group: 'auth', kind: 'number', unit: 'minutes', def: 10, min: 1, max: 60,
    label: 'OTP resend counting window',
    help: 'The window in which repeated OTP requests for one number are counted.',
  },
  {
    key: 'auth.accessTokenMinutes', group: 'auth', kind: 'number', unit: 'minutes', def: 15, min: 5, max: 120, env: 'ACCESS_TTL', fromEnv: ttlToMinutes,
    label: 'App login: access token lasts',
    help: 'Short-lived token; the app renews it quietly. Applies to new logins and renewals.',
    warn: 'Security setting. Longer means a stolen token works for longer.',
  },
  {
    key: 'auth.refreshTokenDays', group: 'auth', kind: 'number', unit: 'days', def: 30, min: 1, max: 90, env: 'REFRESH_TTL_DAYS',
    label: 'App login: stay signed in for',
    help: 'How long a user stays signed in on the phone without logging in again. Applies to new logins.',
  },
  {
    key: 'auth.websiteSessionMinutes', group: 'auth', kind: 'number', unit: 'minutes', def: 120, min: 15, max: 1440,
    label: 'Website login lasts',
    help: 'How long a website visitor stays signed in while active.',
  },
  {
    key: 'auth.adminIdleMinutes', group: 'auth', kind: 'number', unit: 'minutes', def: 30, min: 5, max: 240, env: 'ADMIN_IDLE_TIMEOUT_MINUTES',
    label: 'Admin signs out after being idle',
    help: 'Admins are logged out after this long without any activity.',
  },

  /* ───────────── F. Tracking and limits ───────────── */
  {
    key: 'tracking.apiLogKeepDays', group: 'tracking', kind: 'number', unit: 'days', def: 30, min: 1, max: 90,
    label: 'Keep failed API calls for',
    help: 'Admin → API & Webhook Errors. Only failed calls are saved (successful ones are not); older failures are deleted every hour.',
  },
  {
    key: 'meta.syncEveryMinutes', group: 'tracking', kind: 'number', unit: 'minutes', def: 30, min: 15, max: 360,
    label: 'Copy the Meta ad account every',
    help: 'Admin → Cost analysis → Meta ads. How often the server reads spend, installs and campaigns from Meta (read-only). Meta itself updates about every 15 minutes.',
  },
  {
    key: 'meta.restateDays', group: 'tracking', kind: 'number', unit: 'days', def: 28, min: 7, max: 37,
    label: 'Re-read this many recent days of Meta ads once a night',
    help: 'Meta keeps crediting late installs to ads for a few weeks, so recent days are read again every night after 03:00.',
  },
  {
    key: 'meta.gstPercent', group: 'tracking', kind: 'number', unit: 'count', def: 18, min: 0, max: 28,
    label: 'GST added to Meta ad spend (%)',
    help: 'Meta reports spend without GST; the invoice adds it. Used only for the "with GST" amounts on Cost analysis.',
  },
  {
    key: 'card.offerEnabled', group: 'tracking', kind: 'boolean', unit: 'none', def: false, env: 'CARD_OFFER_ENABLED',
    label: 'Show the credit card offer (app and website)',
    help: 'The novio FD-backed credit card banner, pop-up and card page. Also needs the partner link (CARD_OFFER_URL) in the server environment. Off = nothing about the card is shown anywhere.',
  },
  {
    key: 'card.popupEnabled', group: 'tracking', kind: 'boolean', unit: 'none', def: true,
    label: 'Credit card offer: show the pop-up in the app',
    help: 'The pop-up advertisement shown once on Home. Off = only the Home banner is shown.',
  },
  {
    key: 'card.popupEveryDays', group: 'tracking', kind: 'number', unit: 'days', def: 7, min: 1, max: 90,
    label: 'Credit card offer: show the pop-up again after',
    help: 'How long the app waits before showing the pop-up again to someone who closed it.',
  },
  {
    key: 'card.referralEnabled', group: 'tracking', kind: 'boolean', unit: 'none', def: false, env: 'CARD_REFERRAL_ENABLED',
    label: 'Card referral programme',
    help: 'Refer and earn for the credit card. Off = no new friends are accepted and the Refer screens are hidden. Friends already in progress still count and rewards already earned are still paid.',
  },
  {
    key: 'card.payoutsPaused', group: 'tracking', kind: 'boolean', unit: 'none', def: false,
    label: 'Card referral: pause reward payouts',
    help: 'On = nobody can ask for a reward payout until this is switched off. Rewards keep adding up meanwhile.',
  },
  {
    key: 'card.rewardPerFriend', group: 'tracking', kind: 'number', unit: 'count', def: 100, min: 1, max: 10000,
    label: 'Card referral: reward for each friend who gets the card (rupees)',
    help: 'Added when the friend\'s card is issued. A change applies to friends approved after it.',
  },
  {
    key: 'card.friendsPerPayout', group: 'tracking', kind: 'number', unit: 'count', def: 5, min: 1, max: 50,
    label: 'Card referral: friends needed for one payout',
    help: 'The reward is paid each time this many friends have got the card.',
  },
  {
    key: 'card.friendDays', group: 'tracking', kind: 'number', unit: 'days', def: 30, min: 1, max: 365,
    label: 'Card referral: a friend must get the card within',
    help: 'Counted from the day the friend joined with the code. After it the referral expires and earns nothing.',
  },
  {
    key: 'card.codeEntryDays', group: 'tracking', kind: 'number', unit: 'days', def: 30, min: 1, max: 365,
    label: 'Card referral: a new user can enter a code for',
    help: 'Counted from the day their SwiftLoan account was created. Older accounts cannot be referred.',
  },
  {
    key: 'tracking.clickTtlHours', group: 'tracking', kind: 'number', unit: 'hours', def: 48, min: 1, max: 168, env: 'ATTRIBUTION_CLICK_TTL_HOURS',
    label: 'An install link click can be claimed for',
    help: 'After this long a tapped link can no longer be matched to an install.',
  },
  {
    key: 'tracking.ipWindowMinutes', group: 'tracking', kind: 'number', unit: 'minutes', def: 30, min: 5, max: 240, env: 'ATTRIBUTION_WINDOW_MIN',
    label: 'Match an install to a click on the same network within',
    help: 'Used for installs that carry no exact link code (for example a downloaded APK).',
  },
  {
    key: 'offers.reuseHours', group: 'tracking', kind: 'number', unit: 'hours', def: 24, min: 1, max: 168, env: 'OFFERS_REUSE_HOURS',
    label: 'Reuse saved offers for',
    help: 'Offers are not fetched again from the lender within this time if the applicant\'s details did not change.',
  },
  {
    key: 'pan.dailyLimit', group: 'tracking', kind: 'number', unit: 'count', def: 0, min: 0, max: 50, env: 'PAN_DAILY_LIMIT',
    label: 'PAN checks per person per day',
    help: 'Each check is a paid lender call. 0 = no limit (default). Set a positive number to cap how many one person can run per day.',
    warn: 'Every check costs money.',
  },
  {
    key: 'prefill.digitapEnabled', group: 'tracking', kind: 'boolean', unit: 'none', def: false, env: 'DIGITAP_ENABLED',
    label: 'Fetch details from the mobile number at login (Digitap)',
    help: 'Right after someone verifies their mobile number, their details (name, date of birth, PAN, address) are fetched once in the background, so the application can skip the PAN step and open with the details filled in. Needs the Digitap address, client ID and secret in the server environment. Off = the application starts at the PAN step, as before.',
    warn: 'Each successful lookup is a paid call to Digitap, made for every new sign-in.',
  },
  {
    key: 'yubi.backgroundCheckEnabled', group: 'tracking', kind: 'boolean', unit: 'none', def: false,
    label: 'Ask Yubi for the latest status of people sent in the background',
    help: 'Everyone who checks eligibility is sent to Yubi once. Yubi tells us about changes by itself, but not always. With this on, we ask Yubi for the latest status of each person who has not reached a final answer (disbursed, rejected, no offers), a few at a time. Off = we rely only on what Yubi sends us. People who opened Yubi\'s pages are always checked, with or without this.',
    warn: 'Each check is one call to Yubi. Keep the pace low.',
  },
  {
    key: 'yubi.backgroundPerMinute', group: 'tracking', kind: 'number', unit: 'count', def: 20, min: 1, max: 20,
    label: 'Yubi status checks per minute',
    help: 'How many people are checked each minute, one after another with a gap of about 2.5 seconds. 20 a minute clears about 4,400 people in under 4 hours.',
  },
  {
    key: 'yubi.backgroundEveryHours', group: 'tracking', kind: 'number', unit: 'hours', def: 24, min: 1, max: 720,
    label: 'Check the same person again after',
    help: 'After a person is checked, they are not checked again for this long.',
  },
  {
    key: 'yubi.backgroundMaxAgeDays', group: 'tracking', kind: 'number', unit: 'days', def: 45, min: 1, max: 365,
    label: 'Stop checking a person after',
    help: 'A person sent to Yubi longer ago than this, with no final answer, is no longer checked. What Yubi sends by itself is still saved.',
  },
  {
    key: 'slack.morningAt', group: 'tracking', kind: 'minuteOfDay', unit: 'minuteOfDay', def: 420, min: 0, max: 1439, env: 'SLACK_SNAPSHOT_AT_IST',
    label: 'Slack morning message at (India time)',
    help: 'The first of the three daily Slack messages: all-time totals with YESTERDAY\'s full-day count. Default 7:00am. Keep the three times in order (morning, afternoon, evening).',
  },
  {
    key: 'slack.middayAt', group: 'tracking', kind: 'minuteOfDay', unit: 'minuteOfDay', def: 780, min: 0, max: 1439,
    label: 'Slack afternoon message at (India time)',
    help: 'All-time totals with TODAY\'s count so far. Default 1:00pm.',
  },
  {
    key: 'slack.eveningAt', group: 'tracking', kind: 'minuteOfDay', unit: 'minuteOfDay', def: 1080, min: 0, max: 1439,
    label: 'Slack evening message at (India time)',
    help: 'All-time totals with TODAY\'s count so far. Default 6:00pm.',
  },
];

/**
 * A stage's OWN copy of a shared schedule (see stageSchedules.ts). Its default is a copy of the shared default so that "every default is valid"
 * holds; whether a stage has one is decided by whether an admin SAVED it (`sourceOf` is 'override'), never by its value. Group `stage` is not a
 * tab on the Timings page: these are edited on Stage outreach, through the same API.
 */
function stageScheduleDefs(): ScheduleDef[] {
  const out: ScheduleDef[] = [];
  for (const shared of Object.keys(STAGE_SCHEDULE_STAGES) as SharedSchedule[]) {
    const base = BASE_TIMINGS.find((d) => d.key === shared) as ScheduleDef;
    for (const stage of STAGE_SCHEDULE_STAGES[shared]) {
      const where = STAGE_LABELS[stage] ?? stage;
      out.push({
        key: stageScheduleKey(shared, stage), group: 'stage', kind: 'schedule', unit: 'minutes', def: base.def.map((r) => ({ ...r })),
        maxRows: base.maxRows, maxMinutes: base.maxMinutes,
        ...(shared === 'dropoff.schedule' ? { timeline: true } : {}),
        label: `${base.label} (${where})`,
        help: shared === 'dropoff.schedule'
          ? `The whole timeline for “${where}” only: messages and calls, each a delay after they stop or a set time on a later day. Once one is saved here it replaces “${base.label}”, the daily reminders and the daily follow-up call for this stage.`
          : `A schedule for “${where}” only. Until one is saved here, this stage uses “${base.label}”.`,
      });
    }
  }
  return out;
}

export const TIMINGS: readonly TimingDef[] = [...BASE_TIMINGS, ...stageScheduleDefs()];

const BY_KEY = new Map(TIMINGS.map((d) => [d.key, d]));

export function defOf(key: string): TimingDef {
  const d = BY_KEY.get(key);
  if (!d) throw new Error(`unknown timing key "${key}"`);
  return d;
}
export const isTimingKey = (key: string) => BY_KEY.has(key);

/* ───────────────────────────── validation ───────────────────────────── */

export type Checked = { ok: true; value: TimingValue } | { ok: false; error: string };
const bad = (error: string): Checked => ({ ok: false, error });

const MOBILE = /^[6-9]\d{9}$/;

/** Check an admin-supplied value against its definition. Returns the cleaned value to store. */
export function checkTiming(def: TimingDef, raw: unknown): Checked {
  switch (def.kind) {
    case 'number':
    case 'minuteOfDay': {
      if (raw === '' || raw === null || raw === undefined || typeof raw === 'boolean') return bad('Enter a number');
      const n = Number(raw);
      if (!Number.isFinite(n) || !Number.isInteger(n)) return bad('Enter a whole number');
      if (n < def.min || n > def.max) return bad(`Must be between ${def.min} and ${def.max}`);
      return { ok: true, value: n };
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return { ok: true, value: raw };
      if (raw === 'true' || raw === 'false') return { ok: true, value: raw === 'true' };
      return bad('Must be on or off');
    }
    case 'phones': {
      if (!Array.isArray(raw)) return bad('Must be a list of mobile numbers');
      const out: string[] = [];
      for (const item of raw) {
        const digits = String(item ?? '').replace(/\D/g, '');
        const n = digits.length >= 10 ? digits.slice(-10) : digits;
        if (!MOBILE.test(n)) return bad(`"${String(item)}" is not a 10-digit mobile number`);
        if (!out.includes(n)) out.push(n);
      }
      if (out.length > def.maxItems) return bad(`At most ${def.maxItems} numbers`);
      return { ok: true, value: out };
    }
    case 'schedule': {
      if (!Array.isArray(raw)) return bad('Must be a list of messages');
      if (raw.length < 1) return bad('Add at least one message');
      if (raw.length > def.maxRows) return bad(`At most ${def.maxRows} messages`);
      const rows: ScheduleRow[] = [];
      let prev = -1;
      for (let i = 0; i < raw.length; i++) {
        const r = raw[i] as Partial<ScheduleRow> | null;
        const n = Number(r?.afterMinutes);
        const call = r?.channel === 'call';
        if (call && !def.timeline) return bad(`Row ${i + 1}: calls can only be added to a stage timeline`);
        if (r?.channel !== 'sms' && r?.channel !== 'whatsapp' && !call) return bad(`Row ${i + 1}: channel must be SMS, WhatsApp${def.timeline ? ' or Call' : ''}`);
        if (r?.atClock && !def.timeline) return bad(`Row ${i + 1}: a set time of day is only for a stage timeline`);
        if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) return bad(`Row ${i + 1}: enter whole minutes (0 or more)`);
        if (n > def.maxMinutes) return bad(`Row ${i + 1}: at most ${def.maxMinutes} minutes (${def.maxMinutes / 1440} days)`);
        if (r?.atClock && n < 1440) return bad(`Row ${i + 1}: a set time of day must be on day 1 or later`);
        if (n < prev) return bad(`Row ${i + 1}: must not be earlier than the row above`);
        prev = n;
        rows.push({ channel: r!.channel as ScheduleRow['channel'], afterMinutes: n, ...(r?.atClock ? { atClock: true } : {}) });
      }
      return { ok: true, value: rows };
    }
  }
}

/* ───────────────────────────── resolution ───────────────────────────── */

let overrides: ReadonlyMap<string, unknown> = new Map();

/** The saved admin overrides (timingsStore.ts replaces this from the database). */
export function setOverrides(next: ReadonlyMap<string, unknown>) {
  overrides = next;
}
export function getOverrides(): ReadonlyMap<string, unknown> {
  return overrides;
}

function envValue(def: TimingDef): TimingValue | undefined {
  if (!def.env) return undefined;
  const raw = process.env[def.env];
  if (raw == null || raw.trim() === '') return undefined;
  if (def.kind === 'boolean') return /^(1|true|yes)$/i.test(raw.trim());
  if (def.kind === 'number') {
    const n = def.fromEnv ? def.fromEnv(raw) : Number(raw);
    return n !== undefined && Number.isFinite(n) ? n : undefined;
  }
  if (def.kind === 'minuteOfDay') {
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 && n <= 1439 ? n : undefined;
  }
  return undefined;
}

export type Source = 'override' | 'env' | 'default';

export function sourceOf(def: TimingDef): Source {
  if (overrides.has(def.key)) return 'override';
  return envValue(def) !== undefined ? 'env' : 'default';
}

export function effective(def: TimingDef): TimingValue {
  if (overrides.has(def.key)) return overrides.get(def.key) as TimingValue;
  const e = envValue(def);
  return e !== undefined ? e : def.def;
}

function typed<T extends TimingValue>(key: string, kind: TimingDef['kind'][]): T {
  const d = defOf(key);
  if (!kind.includes(d.kind)) throw new Error(`timing "${key}" is a ${d.kind}, not ${kind.join('/')}`);
  return effective(d) as T;
}

/**
 * The schedule to use for a person at a stage: that stage's own if an admin saved one, else the shared one. `stage` null (a status that
 * belongs to no stage) always uses the shared schedule.
 */
export function stageScheduleRows(shared: SharedSchedule, stage: string | null | undefined): ScheduleRow[] {
  if (stage) {
    const key = stageScheduleKey(shared, stage);
    const d = BY_KEY.get(key);
    if (d && sourceOf(d) === 'override') return effective(d) as ScheduleRow[];
  }
  return effective(defOf(shared)) as ScheduleRow[];
}

export function hasStageSchedule(shared: SharedSchedule, stage: string | null | undefined): boolean {
  if (!stage) return false;
  const d = BY_KEY.get(stageScheduleKey(shared, stage));
  return !!d && sourceOf(d) === 'override';
}

/** Synchronous, cached reads. These are the only way server code should read a setting that is on the Timings page. */
export const timing = {
  num: (key: string) => typed<number>(key, ['number', 'minuteOfDay']),
  bool: (key: string) => typed<boolean>(key, ['boolean']),
  schedule: (key: string) => typed<ScheduleRow[]>(key, ['schedule']),
  phones: (key: string) => typed<string[]>(key, ['phones']),
  /** Minutes → milliseconds, for the many callers that think in ms. */
  minutesMs: (key: string) => typed<number>(key, ['number']) * 60_000,
  hoursMs: (key: string) => typed<number>(key, ['number']) * 3_600_000,
  daysMs: (key: string) => typed<number>(key, ['number']) * 86_400_000,
  secondsMs: (key: string) => typed<number>(key, ['number']) * 1_000,
};

/** Everything the admin page needs for one setting. */
export function describeTiming(def: TimingDef) {
  const plain: Record<string, unknown> = { ...def };
  delete plain.fromEnv; // a function: not part of what the admin page needs
  return { ...(plain as unknown as TimingDef), effective: effective(def), source: sourceOf(def) };
}
