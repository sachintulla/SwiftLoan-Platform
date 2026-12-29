# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

SwiftLoan is a **React Native CLI** app (RN 0.86, React 19, TypeScript) that is a
**faithful, screen-for-screen mirror of a design bundle** (a loan-marketplace
prototype). Fidelity to the original design is the point — do not "improve",
restyle, or restructure screens unless asked. All 25 screen files / 26 routes are
already built. A separate scalable backend lives in `server/`.

> Note: the actual stack differs from common RN defaults. There is **no Expo, no
> React Navigation, no Zustand/Redux, no NativeWind**. See below.

## Commands

App (run from repo root):
```sh
npm start                         # Metro bundler
npm run ios                       # build + run iOS  (see CocoaPods gotcha below)
npm run android                   # build + run Android
npm test                          # Jest — 110 tests
npx jest __tests__/logic.test.ts  # run a single test file
npx jest -t "UC-N3"               # run tests matching a name
npm run typecheck                 # tsc --noEmit
npm run lint                      # eslint
```

Backend (run from `server/`, needs local Postgres on :5432):
```sh
cd server
npm start            # tsx src/index.ts  → http://localhost:4000
npm run seed         # seed lender-partner catalog
npm run smoke        # 20-check end-to-end API test (server must be running)
npm run prisma:push  # apply prisma/schema.prisma to the DB + regenerate client
npm run typecheck
```
DB `swiftloan_db` on the local Postgres (see `server/.env`). Prisma is pinned to
**v6** on purpose — v7 dropped `url` from the datasource block and requires driver
adapters.

## Architecture (the parts that need multiple files to understand)

### Navigation is a hand-rolled state machine — not a router library
- `src/state/store.ts` — a React Context + `useReducer` holding **all app state**
  (current `screen`, form fields, auth/OTP, profile, etc.). Exposes
  `go(screen)`, `back()`, `set(patch)`, `showToast()`, `reset()`.
- Navigation graph lives in the `PREV` map (back-stack parents, ported from the
  design's `prevMap`) plus timed auto-transitions in an effect (`splash→language`,
  `finding→offers`, both 2.6s).
- `src/Router.tsx` renders `SCREENS[state.screen]`; unknown routes fall back to a
  placeholder.
- **To add/replace a screen:** build the component in `src/screens/`, register it
  in `src/screens/index.ts` (`SCREENS` map), and add a `PREV` entry in
  `store.ts` for its back-arrow target. That's the whole wiring.
- Quirks that are intentional: `otp` is the `otpSent` state of the `mobile`
  screen (aliased to the same component); `apply/income/residence/consent/
  prequalify` are logic-only dead routes with no design markup and are deliberately
  unbuilt.

### Screens compose a small primitive layer
- `src/components/Frame.tsx` — `Screen` (the wrapper: background variant
  `app|hero|plain`, safe-area, scroll, optional `bottomNav`), `AppHeader`,
  `BottomNav` (Home/Loans/Profile), `AppBackground`/`HeroBackground`, `Toast`.
  Almost every screen starts with `<Screen>`.
- `src/components/Controls.tsx` — `PrimaryButton`, `Field`, `Chips`, `Toggle`,
  `Slider` (PanResponder), `ConsentRow`, `Card`, `StepBadge`, etc.
- Other shared pieces: `Icon`, `Logo`, `Calendar`, `EmiCalculator`, `Kyc`,
  `StepDots`. Animated count-ups use the `useDrive(ms)` hook (`src/utils`).
- `src/components/common/` — `Loading`/`Skeleton`, `ErrorState` (with retry),
  `Empty`. Data screens (offers, loans, repay, profile) render one of these
  around fetched data.

### Design tokens, fonts, icons — use these, never raw values
- `src/theme/tokens.ts` — colors (primary `#079FA0`, mint `#2FB183`, ink
  `#0A3F41`), gradients, `radius`, and the `inr()`/`rupee()` Indian currency
  formatters. Screens must pull colors from here.
- Typography: call `font(weight)` (→ the correct bundled Inter family). Weights are
  separate font files, not a numeric `fontWeight`. Fonts (Inter + Material Symbols
  Outlined) were extracted from the design bundle into `assets/fonts/` and linked
  via `react-native.config.js`.
- Icons: `<Icon name="chevron_right" />` renders a **Material Symbols ligature** —
  names are snake_case glyph names, exactly as in the source design.

### i18n
- `src/i18n/strings.ts` holds the full `en`/`hi` table (te/hinglish/tenglish fall
  back to `en`). Screens read copy via the `useT()` hook; user-facing strings come
  from here, not string literals. `strings.ts` is `@ts-nocheck` because the source
  table has an intentional duplicate key.

### Backend (`server/`) is a separate workspace
- Node + Express + TypeScript + Prisma + PostgreSQL. Layered:
  `modules/*.routes.ts` (auth, users, applications, kyc, loans, catalog, tools,
  support) → `lib/prisma.ts`. Auth = JWT access + rotating refresh tokens.
- Data model (`server/prisma/schema.prisma`) is derived from the app flow:
  application funnel → `LoanApplication` → `Offer` → `Loan` + `Repayment[]`.
- The app calls it through `src/api/client.ts` (base URL auto-selects
  `localhost` on iOS, `10.0.2.2` on Android). **Wired flows:** auth (mobile/OTP →
  `verifyOtp`, "Skip" → `ensureSession` anonymous login), profile (load/save/
  language/notifications), and the loan funnel (basic → createApplication →
  basicpan → finding/prequalify → offers → handoff → loan; loans/repay
  read live). Screens hold a session token in the api-client module + mirror
  `authUser`/`applicationId`/`loanId` in the store. Endpoints that need auth
  degrade gracefully to the design's demo data when offline/guest.
- `server/` is **excluded** from the app's `tsconfig.json`, `jest.config.js`, and
  `metro.config.js` (blockList) — keep it that way to avoid haste/type collisions.

## Testing
- Jest + React Native Testing Library. Preset is `@react-native/jest-preset`
  (a separate package in RN 0.86). Native modules are mocked in `jest.setup.js`
  (linear-gradient, svg, safe-area-context).
- Test IDs map to the use-case matrix in `docs/USE_CASES.md`. Render tests query
  by human-readable text — prefer unique strings (some titles appear twice).

## Environment gotchas
- **iOS pods:** `pod install` fails with an ASCII-8BIT/Unicode error unless run
  with a UTF-8 locale: `cd ios && LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pod install`.
- **Stale Metro:** if screens render wrong/stale on launch, another project's Metro
  is on :8081 — kill it and `npx react-native start --reset-cache` from this repo.
- New Architecture (bridgeless) is on; `console.log` does not stream to the Metro
  terminal by default.
- **Android push (Upshot):** needs `android/app/google-services.json` from Firebase project
  **`swiftloan-ai`** (client `ai.swiftloan.app`). It is gitignored, so a release built from a clean
  git copy must have it copied in. `assembleRelease`/`bundleRelease` now fail without it (or with
  the old `swiftloan-de051` file); `-PallowNoFirebase` overrides. Play codes 24–35 shipped with no
  push token because of this.
- **iOS Firebase:** `ios/GoogleService-Info.plist` (project `swiftloan-ai`, bundle `ai.swiftloan.app`) is gitignored too; the
  "Copy Firebase config" build phase puts it in the app when present. Without it iOS sends no Firebase events (a Release build warns).

---

## New work: Admin Dashboard + Tracking layer

> Everything below this line is additive. The mobile app and existing server/
> are NOT to be modified — only extended where explicitly stated.

### If resuming after interruption
1. Read this entire file first
2. Check "Build progress" below to see what is done
3. Read already-created files to understand current state
4. Continue from the first unchecked item
5. Do not restart or rebuild anything already marked complete

### Ports
- Mobile app backend (existing):  http://localhost:4000  (server/)
- Admin dashboard:                http://localhost:4001  (admin/)

### Tracking extension — where to add it in the existing app
The existing `src/api/client.ts` already handles all API calls.
Tracking calls must be added here as new functions — do NOT create a
separate tracking service file or modify any screen files.

New functions to add to `src/api/client.ts`:
  trackEvent(event_type, event_name, screen, metadata?)
    → POST server/  /api/track/event
  trackOnboardingStep(step_number, step_name, status, time_spent_seconds)
    → POST server/  /api/track/onboarding/step
  trackLoanStep(loan_id, step_name, status, time_spent_seconds, hold_reason?)
    → POST server/  /api/track/loan/step
  trackSessionStart(device_info)
    → POST server/  /api/track/session/start
  trackSessionEnd(session_id, pages_visited)
    → POST server/  /api/track/session/end

Tracking calls are fire-and-forget (do not await, do not block UI).
Add them as side-effects only — never change any screen's rendering logic.

### New server modules to add inside server/
Add these route modules to the existing Express server in server/src/modules/:
  tracking.routes.ts   — /api/track/* endpoints
  admin.routes.ts      — /api/admin/* endpoints (users, onboarding, loans,
                         leads, downloads, dashboard, notifications)
  adminAuth.routes.ts  — /api/admin/auth/* endpoints

Add new Prisma models to server/prisma/schema.prisma (additive only):
  Session, ActivityEvent, OnboardingFunnel, AnonymousLead, AppDownload,
  AdminUser, Notification

Run `npm run prisma:push` after schema changes. Do NOT modify existing models:
  User, LoanApplication, Offer, Loan, Repayment

### Admin dashboard is a separate Next.js app in admin/
It is completely separate from the RN app and server/.
It runs on port 4001 and talks to server/ at http://localhost:4000.

### Money units: whole rupees, everywhere
There is one unit: **whole rupees** (database, API, website, app, admin, voice agent). Every amount field (`Lead.amount`, `PrequalifyingOffer.amount`,
`LoanApplication.amount`, `Offer.amount/emi/processingFee`, `Loan.principal/emiAmount/outstanding`, `Repayment.amount`, `User.monthlyIncome`) holds the number the person sees. There is no paise, and no ×100 / ÷100 for money anywhere.
The admin has one formatter, `inr` (and `inrCompact` for stat tiles) in `admin/src/lib/format.ts`; the server's `lib/rupees.ts` formats rupees for spoken and written text. A test fails if any admin source mentions paise or converts money by 100.
The four tables that used to hold paise were converted by migration `20261029120000_amounts_in_rupees` (which also converts the amounts copied into `lead_captured` journey/activity events and queued Upshot nudge payloads): apply it in the same
deploy as the code, never one without the other.
**Credit score: one source only** (owner, 2026-11-18). It was removed on 2026-11-09 (migration `20261109120000_drop_user_credit_score`) and re-added as `User.creditScore` ONLY for the score Digitap returns at login (see "Details from the mobile number at login"). It is omitted from every query by default (`lib/prisma.ts`), so no customer payload carries it; there is still no `/users/me/credit-score`, the Aurix `bureau_score` webhook field is ignored and the eligibility request carries no score. Do not add another source or show it to the customer.

### Global decisions for new work
- All new API responses: { success, data, message, pagination?, error? }
- Status colours (consistent across admin dashboard):
    completed/approved/disbursed = green
    in_progress/submitted/active = blue
    paused/on_hold/pending       = amber
    abandoned/rejected/failed    = red
    anonymous/not_started        = grey
    converted                    = teal
- All amounts are whole rupees everywhere (database, API, website, app, admin, agent): there is no paise unit and no ×100 / ÷100 conversion
- Tracking calls are fire-and-forget — never block UI

### Build progress

#### Server — tracking + admin extension
- [x] Add new Prisma models (Session, ActivityEvent, OnboardingFunnel,
      AnonymousLead, AppDownload, AdminUser, Notification)  + AdminRefreshToken
- [ ] Run prisma:push   (BLOCKED: needs DATABASE_URL for hosted Postgres)
- [x] tracking.routes.ts — /api/track/* endpoints
- [x] admin.routes.ts — users, onboarding, loans, leads, downloads,
      dashboard overview, dashboard realtime, dashboard charts, live feed
- [x] adminAuth.routes.ts — admin login/logout/me (+ refresh)
- [x] BullMQ jobs: idle-detector, loan-stale, onboarding-stale,
      notification-sender  (Redis-optional; in-process fallback)
- [x] Seed: 50 users, 200 events, 20 onboarding records, 15 loans,
      30 leads, 20 downloads, 5 admin users  (npm run seed:ws4)

#### Mobile app — tracking side-effects only
- [x] Add trackEvent, trackOnboardingStep, trackLoanStep,
      trackSessionStart, trackSessionEnd to src/api/client.ts
- [x] Add fire-and-forget tracking calls at screen transitions
      (store.ts dispatch points — no screen file changes)

#### Admin Dashboard (admin/ — Next.js 14)   [builds clean, port 4001]
- [x] Project setup + dependencies (Next 14, SWR, Recharts)
- [x] Auth (login page + token-guarded Shell)
- [x] Layout (sidebar with live badge counts + topbar)
- [x] Shared components (StatCard, StatusBadge, FunnelChart, PipelineBar,
      LiveFeed, StepTracker, charts, DataTable-style tables, etc.)
- [x] Page: Master Overview
- [x] Page: Onboarding List
- [x] Page: Single Onboarding Journey
- [x] Page: Loan Pipeline
- [x] Page: Single Loan Journey
- [x] Page: Leads & Contact Us  (inline status edit)
- [x] Page: Single Lead Journey (/leads/[id]: stage tracker, attribution,
      status+note editor, converted-user link)
- [x] Page: App Downloads
- [x] Page: All Users (no longer in the sidebar since 2026-11-09: folded into Customers, whose **Unverified numbers** toggle
      (`?otp=unverified`, `lib/listFilters.ts customerOtpWhere`) lists only people who asked for an OTP and never entered it;
      the default list hides them; `otp=all` = no filter, used by phone lookups. `/users/:id` still opens from links.)
- [x] Page: User Profile
- [x] Page: Analytics
- [x] Page: Notifications

#### Ello voice-navigation widget (admin/)
- [x] Ported self-contained Getello client (admin/src/lib/ello-agent.ts)
- [x] Dashboard navigation tools (ello-tools-admin.ts): go_to_page, open_loan,
      open_lead, open_user, go_back — Next router + admin API search
- [x] Floating mic VoiceWidget mounted in Shell (env-gated)
- [x] Env wired (admin/.env.local + render.yaml NEXT_PUBLIC_ELLO_*)
- [x] Assistant system prompt: prompts/ello-admin-navigator-prompt.md
      (needs a Native Mode / Gemini Live assistant on the ello dashboard)

GO-LIVE (remaining): set server/.env DATABASE_URL (hosted Postgres) →
`cd server && npm run prisma:push && npm run seed:ws4 && npm start` →
`cd admin && npm run dev` (http://localhost:4001, login admin@swiftloan.com / admin123).

#### Support tickets (website Support page → admin dashboard → email)
- Customer raises a ticket on the website's `/account/support` (or the app's `createTicket`) →
  `POST /api/support/tickets` (`server/src/modules/support.routes.ts`): category + subject + message,
  optional linked application, rate-limited (3 / 10 min, 10 / day). Public reference = `SL-T-00042`.
- Notification email goes to `SUPPORT_NOTIFY_TO` via SMTP (`server/src/lib/mail.ts`, template in
  `lib/supportTickets.ts`, unit-tested). Env: `SMTP_HOST/PORT/SECURE/USER/PASS`, `MAIL_FROM`,
  `SUPPORT_NOTIFY_TO`, `ADMIN_DASHBOARD_URL`. Unset SMTP = ticket still saved, email skipped
  (`emailError` recorded, shown in admin with a Resend button). Email is fire-and-forget.
- Admin: `/support` page (`admin/src/app/(dash)/support`) backed by `/api/admin/support` —
  filter, status, reply to customer (`adminNote`, shown on the customer's ticket), resend email.
  Sidebar badge = open + in-progress count.
- Schema change shipped as `prisma/migrations/20261006120000_support_ticket_workflow` (additive).
  Note: `prisma migrate dev` can't build its shadow DB here (old `PreApprovedPlan` baseline
  migration) — write the SQL by hand and apply with `prisma migrate deploy`.

---

## UI sound effects + agent action choreography (`src/feedback/`)

**Sound policy (global keys in `src/config/sounds.ts`):**
- `UI_SOUNDS_ENABLED` (master): `false` = no sound anywhere (the agent's visual effects still run).
- `UI_SOUNDS_MANUAL_TEST_MODE`: shipped as `false` — the USER'S own taps, typing, sliders, scrolling
  and menu-bar taps are ALL silent; sound plays only while the voice agent works the screen (scroll
  roll, key ticks, soft-pop taps/select/toggle, slider detents, the error cue, nav). The agent's
  focus ring and successful fills are deliberately SILENT — the click that follows is the only sound.
  `true` = test mode: manual interaction also plays the full set so it can be tried by hand. Don't
  add `playSound` calls to user-driven handlers — use `playManualSound` (silent unless test mode).
  `setSoundsEnabled()` / `setManualSoundsEnabled()` override at runtime (tests).

- `sounds.ts` — `playSound(name)` / `playTypingTick()`; clips are synthesised by
  `scripts/gen-sounds.js` into `soundData.ts` (base64 WAV; re-run the script to retune) and loaded
  once into the native **`UiSound`** module (`android/.../uisound/UiSoundModule.kt` SoundPool;
  `ios/SwiftLoan/UiSound/UiSoundModule.swift` System Sounds, exposed to JS as `UiSound` via
  `RCT_EXTERN_REMAP_MODULE`). Nothing to link; no-op if the module is missing (Jest / stale build).
- `boot.ts` (first import in `index.js`) swaps react-native's `Pressable` for one that registers
  each labelled button with the agent (`installPressableFx.ts`) — covers the 116+ raw Pressables with
  no screen edits. It is silent; it only enables scroll-into-view and the agent's ring/ripple.
- `agentFx.ts` — what `perform_ui_action` / `navigate` (tools.ts) do around every agent action:
  `revealTarget` scrolls the control into view (via the scroller `<Screen>` registers and the
  per-control refs from `useAgentFx`; controls flagged `fixed`, i.e. the tab bar, are never scrolled
  to), `agentApproach` lights it (ring, no sound), `typeText` types character-by-character with
  key ticks (always writes through a FRESH target — the registered handler goes stale per render),
  `slideTo` walks sliders, `agentPress` dips + clicks, `agentSettle` ends silently (only a refused entry plays the error cue). Typing has a
  ~1.5 s budget and batches characters when a step is slow (each keystroke re-renders the whole
  screen: 26 chars took 8.7 s on the Redmi dev build before, 1.9 s after). `perform_ui_action`
  calls run one at a time (queued) so they can't interleave. All pacing is skipped under Jest
  (`configureFx({instant})`); visual animations are also off under Jest (`animate`) because
  Animated's 0 ms rAF shim spins on a faked clock.
- Controls (`Controls.tsx`) each call `useAgentFx(label, group)` and render `<AgentRing/>`.
- Mic caveat: UI sounds play on the sonification stream at low volume; the agent's mic is open
  during a call, so keep new sounds short/quiet or they can be transcribed as stray user turns.
- **Website parity (`website-next/src/feedback/`):** the website has the same system — `config/sounds.ts` (same two
  switches), `sounds.ts` (WebAudio, lazy-loaded at call start), `agentFx.ts` (DOM: reveal, ring + ripple overlays, typing
  ticks, slider detents, press dip), `manual.ts` (visitor cues, test mode only), wired into the tools in
  `VoiceWidget.tsx`. `scripts/gen-sounds.js` writes both copies of `soundData.ts`. Keep the two policies identical.

## Website language (`website-next/`)

- Exactly three languages — English, Hindi, Telugu — in `src/lib/i18n.tsx` (`LANGS`, `defineCopy`, `useCopy`). The choice is
  stored in `localStorage` (`sl_lang`) and restored after hydration. The switch is the header menu on marketing pages and
  `components/site/LanguageSwitcher.tsx` inside the `/apply/*` and `/account/*` shells (the header is hidden there); the
  voice assistant's `set_language` drives the same context.
- Copy lives in `src/i18n/*.ts` (one module per area: `apply-shell`, `apply-flow`, `apply-details`, `apply-offers`,
  `apply-compare`, `account`, `account-support`, `status`). The `en` entry is the source and must match the page
  character-for-character. Option pills keep the English string as the VALUE (`ChipGroup renderLabel` translates only the
  display). Brand/technical terms stay in Latin script (SwiftLoan, PAN, OTP, EMI, KFS, Aadhaar, APR, GST, UPI, eKYC, RBI, NBFC).
  Status labels come from `useStatusMeta()`. Not translated (legal text, English on purpose): the privacy-policy body
  (`src/content/privacyBody.ts`) and the compliance page.
- **Voice must not depend on page wording.** Controls are found by their on-screen text, so in Hindi/Telugu the assistant
  passes back the translated label it read. The things that must hold in every language are marked, not matched:
  `data-voice-gate` (logout, apply-offer, confirm-loan, verify-pan, submit-ticket, skip-step), `data-voice-otp`,
  `data-voice-sensitive`, and `aria-busy="true"` on loading placeholders. New gated buttons need the attribute.
- A word the owner has asked not to use: Telugu "మొదలుపెడదాం" — keep it out of all copy.


---

## Install attribution (friend referrals were removed on 2026-11-23)

Shareable link `GET /dl?ref=<referral code>` (`server/src/modules/referral.routes.ts`, pure logic in
`lib/attribution.ts`, DB logic in `lib/referral.ts`). It logs an `AppClick` (IP/UA stored as keyed HMAC hashes only,
purged after 48 h by the `click-purge` job) then redirects: Android → `ANDROID_STORE_URL` (a `play.google.com` URL gets
the Play `referrer=click_id…` param), iOS → an interstitial that copies `swiftloan-ref:<token>` to the clipboard, then
`IOS_STORE_URL` (TestFlight/App Store). **Both store URLs are DUMMY defaults until the real listings exist.**
- First launch (`store.ts` boot effect, once per install via AsyncStorage `swiftloan.install.claimed`; already-signed-in
  devices are skipped) reads the OS signal (`utils/installSignals.ts` → native `InstallReferrer` (Android, Play Install
  Referrer API) / `Attribution` (iOS clipboard)) and calls `POST /api/attribution/claim`. Match order: Play referrer →
  clipboard token → same-IP click inside `ATTRIBUTION_WINDOW_MIN` (only if exactly ONE candidate, OS version breaks ties).
  Sideloaded APKs have no Play referrer, so they use the IP window. Replaces the old per-process `trackInstall`.
- Friend referrals (codes, `/api/referrals/*`, the app's Refer-a-friend screen, the admin Referrals page) are gone: see
  "Removed features" below. `/api/attribution/claim` still returns `referral: null` so installed app versions keep parsing it.
  Admin: Matched-by/Ref columns on App Downloads. Migration `20261009000000_install_attribution_referrals` created the tables.
- Privacy to declare in store forms: IP address + device identifiers for app functionality/analytics; no ATT prompt
  (nothing is shared with ad networks).

---

## Partner lenders on the website (Yubi alt-offers + Revasure)

Same server endpoints as the app — nothing lender-specific is client-only.
- **Revasure** needs no client code: the server fires its Create-Lead inside `POST /applications/:id/prequalify`, which the
  website's `/apply/finding` already calls. `REVASURE_TOKEN` is env-only (no fallback in source; unset = disabled), and a
  remote `http://` base needs `REVASURE_ALLOW_INSECURE=true`.
- **Yubi / YMPL** on the website: a **Get more offers** button (`components/apply/GetMoreOffers.tsx`, `hooks/useAltOffer.ts`,
  `lib/altOffers.ts`, pure rules in `lib/altOfferLogic.ts`) on `/apply/offers` — below the offers, and as the "nothing matched"
  variant in the empty states. Shown when `GET /config/features` → `altOffers` and an application exists. Click → `POST /alt-offer`
  → the SAME tab navigates to the partner journey (a top-level navigation). **It cannot be shown in an iframe**: YMPL sends
  `X-Frame-Options: DENY` + `frame-ancestors none` (the app's WebView isn't a frame, so it ignores that). Don't re-add an iframe/
  proxy without Yubi allow-listing our origins. The website can't see the partner's "Proceed" tap, so it asks "Did you proceed?"
  when the visitor is back (`sl_alt_pending` in sessionStorage; asked on arrival / Back / focus) → `POST /alt-offer/applied`;
  applied referrals appear in My Applications (`partnerReferrals`). `/partner/return` is where YMPL sends the user back
  (`YUBI_RETURN_URL=https://swiftloan.ai/partner/return`). Voice: `data-voice-gate="explore-lenders"`.
- **Local dev behind a TLS-inspecting proxy:** `server/src/lib/devCa.ts` makes outbound `fetch` trust `NODE_EXTRA_CA_CERTS` from `.env`
  (Node only reads that variable at process start, so dotenv alone silently failed → Aurix/Yubi `SELF_SIGNED_CERT_IN_CHAIN`). No-op in production.
- Website tests: `cd website-next && npm test` (vitest + jsdom); run in CI.

## Partner-call limits (prequalify)

- **Revasure — one lead per phone number, ever.** `createRevasureLead` checks-and-claims under a per-number advisory lock
  (`server/src/lib/revasureLead.ts`): if a lead Revasure decided on (`success` / `duplicate` / `ineligible`) already exists for the
  user or that number (matched on the stored request's `mobile_number`), or one is in flight, it returns `status: 'skipped'` and sends
  nothing. A *failed* attempt (bad token, outage) does not block, so it can be retried once fixed. If it cannot check/record, it
  does not send (fails closed).
- **Aurix — only re-fetch offers when the applicant's details changed.** `lib/offersReuse.ts` fingerprints exactly the
  profile + application fields the eligible_offers request is built from and stores it on `LoanApplication.offersSignature`
  with `offersFetchedAt`. Prequalify reuses stored offers (this application's own, or copies from the user's recent application
  with the same fingerprint — `lib/offersReuseDb.ts`) and skips the lender call; any change to those details (income, PAN,
  address, amount, tenure, …) triggers a fresh call. Technical failures are never remembered, so they stay retryable. Reuse
  window `OFFERS_REUSE_HOURS` (default 24, matching the "valid for 24 hours" promise; `0` = never expires). A cached Aurix
  token that is rejected (401) is replaced and retried once.
- **Yubi is deliberately untouched** (its pre-warm still runs on every prequalify; the partner handles its own limits).
- Terminology: a `LoanApplication` is created when the applicant submits their details (before offers); fetching offers
  (prequalify) fills it with `Offer` rows; a `LenderApplication` is created only when they apply to a specific lender's offer.

---

## PAN handling (never stored in the clear)

- A PAN is **never** stored, returned or logged in plaintext. Where it is genuinely needed (the lender eligibility call and
  the Revasure lead are made server-side, after the user typed it) it lives in `User.panEnc` / `LoanApplication.panEnc`,
  AES-256-GCM encrypted with the env-only `PII_ENCRYPTION_KEY` (`server/src/lib/pii.ts`; production refuses to boot without
  it; never rotate by just changing the value).
- `server/src/lib/storedPan.ts` is the **only** reader/writer. `lib/prisma.ts` omits `panNumber`/`panEnc` from every query by
  default, so a plain `findUnique`/`include`/`res.json(row)` cannot leak one; use `loadPan(userId, applicationId?)` and decrypt
  in memory for that one call. APIs expose only `User.panOnFile` (boolean). The offers fingerprint uses a keyed hash, not the PAN.
- The legacy plaintext `panNumber` columns are deprecated and never written. Run `cd server && npm run pan:encrypt` (after the
  `20261015120000_encrypted_pan` migration, same `PII_ENCRYPTION_KEY` as the API) to encrypt existing values and null the
  plaintext; once `SELECT count(*) … WHERE "panNumber" IS NOT NULL` is 0 in User and LoanApplication, drop the columns.
- Clients never pre-fill the PAN field and never keep the PAN: the website's Step-1→2 hand-off holds only a masked form
  (`XXXXXX234A`), and Step 2 asks the server to attach the user's own PAN (`PATCH /applications/:id {usePanOnFile:true}`).
- `PanRecord.dataEnc` (encrypted PAN-verification cache: PAN, prefill, raw response) uses the same key.

---

## Meta (Facebook) ads measurement — app SDK + website Pixel + Conversions API

Full detail in `docs/META_SDK_INTEGRATION.md`. Everything is **off until credentials exist**.
- Reports ONLY a few coarse funnel moments, no parameters: `Lead` (website lead form), `CompleteRegistration` (`otp_verified`),
  `IdentityVerified` (PAN step, no PAN), `EligibilityCompleted`, `OffersReceived`, `ViewContent` (offers page),
  `InitiateCheckout` (`offer_selected`), `SubmitApplication`, and app-only `LoanDisbursed`. Never amounts/APR/lender/the PAN.
  `LoanDisbursed` is policy-sensitive (financial status) — one line in `META_APP_EVENT_FOR` to drop. Repeatable steps fire once per session.
  Hooked as one line inside each Upshot `upshotEvent` (`metaTrackFromAppEvent` / `metaTrackFromWebEvent`) — no screen edits.
- App (`src/analytics/meta.ts`, `react-native-fbsdk-next`): no advertising ID (AD_ID stays stripped), no ATT prompt, no
  native auto-init; needs `META_CLIENT_TOKEN`; demo builds excluded unless `SWIFTLOAN_META_ALLOW_DEMO`.
- Website: Pixel loads only after the visitor accepts the consent banner (`MetaPixel.tsx`); `NEXT_PUBLIC_META_PIXEL_ID`.
- Server: `POST /api/meta/event` relays to the Conversions API (`lib/metaCapi.ts`), hashes ids, dedups via shared `eventID`;
  needs `META_PIXEL_ID` + `META_CAPI_TOKEN`.
- Don't ship in a store build until the privacy policy / Data Safety / App Store labels are updated (see §6 of the doc).

---

## WhatsApp via Voxvalley (replaced Infobip)

- Provider key `voxvalley` (Admin → Configs → WhatsApp). `server/src/lib/whatsapp.ts` posts to
  `{baseUrl}/api/v1/whatsapp/send` with `Authorization: Bearer <project authToken>` + `projectid` in the body. A 200 only
  means **queued**; failures are HTTP 400 or `status: "FAILED"`. Secret is `authToken`; settings: `projectId`, `sender`
  (active WABA number), `defaultTemplate`, `messageCategory`, `callbackUrl`, `siteUrl`, `stallTemplates`.
- **Stuck-stage nudges** (`lib/stallWhatsapp.ts`, called from `evaluateRule`): a `whatsapp`-channel stall rule sends the
  approved template mapped to its trigger stage in `settings.stallTemplates` (`{name}/{ref}/{offerCount}/{siteUrl}` tokens;
  a customer missing a value is skipped, never sent a blank). Stage with no mapping, or integration off → falls back to the
  Upshot event as before. Guards: calling hours, 1 per customer per `STALL_WA_COOLDOWN_HOURS` (24), `STALL_WA_MAX_PER_CUSTOMER`
  (3) lifetime, only stalls newer than `STALL_WA_MAX_AGE_HOURS` (24) so enabling a rule never messages the backlog, do-not-contact
  skipped, `OutboundRequest` row claimed before sending, failures not retried. New seeded `WHATSAPP — …` rules start **disabled**
  and all use a **30-minute** stall delay. Shipped `stallTemplates` defaults are merged UNDER what the dashboard saved (saved
  entry wins; blank `template` = back to Upshot), so new stages reach environments that already saved the form.
  Seeding only inserts missing rules — an existing rule's delay is edited on the Notifications rules page, not by the seed.
- **WhatsApp has NEVER delivered (checked 2026-11-03 in the Vox portal):** every one of the 553 messages our server handed to Vox sits at status
  `SUBMITTED` — 0 Sent / 0 Delivered / 0 Failed, cost 0 — i.e. Vox accepts (`Message queued for delivery`, validates the template name) but never
  forwards to Meta. WABA `1073827025115920` is ACTIVE, 24 templates Approved (English), all three senders CONNECTED with quality UNKNOWN (never sent),
  and Vox has our delivery webhook configured for `919000209457`. Nothing on our side can fix this: it is a Vox dispatch fault for the WhatsApp
  project — raise it with Vox support quoting message ids from Admin → Messages. The Admin card ("Vox accepted N … none confirmed delivered") is
  the live symptom. Until it is fixed, assume no WhatsApp reaches anyone (the WhatsApp journey keeps running and logging correctly).
- **WhatsApp send is blocked on Vox's side (as of 2026-10-16):** `POST https://cpaas.voxdigitals.com/api/v1/whatsapp/send` (and `/api/v2/…`)
  return nginx `405` even from Vox's own docs "Test API" tab — the real host/path must come from Vox support. Set it via the card's
  Advanced `baseUrl`/`sendPath`. A direct **Meta Cloud API** backend also exists (`meta_whatsapp` integration: `phoneNumberId` +
  `accessToken`); when it is enabled it is used instead of Voxvalley. No live WhatsApp send has been verified yet.
- **SMS works and is the live stuck-stage channel:** `lib/voxSms.ts` posts to `settings.smsUrl`
  (`https://cpaas.voxdigitals.com/sms-customer-apis/sms/v2/send`) with the project token IN THE BODY as `authtoken`, plus
  `projectid`, `from` (`smsSender`, DLT sender ID), `to` (`+91…`), `template_id` and `body`. India SMS is DLT-regulated: the body
  must match the registered template (`smsTemplateId`/`smsBody`) exactly — the admin form uses a textarea so its line break
  survives. `lib/stallSms.ts` is called from `evaluateRule` for `sms`-channel rules (8 seeded `SMS — …` rules, one per funnel
  step, **30-minute** delay, enabled; per-stage text via `settings.smsTemplates[triggerEvent]`). Same guards as WhatsApp
  (calling hours, 1 per `STALL_SMS_COOLDOWN_HOURS`=24, `STALL_SMS_MAX_PER_CUSTOMER`=3, only stalls < `STALL_SMS_MAX_AGE_HOURS`=24,
  DNC skipped, key claimed before sending, failures not retried). Nothing sends until the Voxvalley integration is enabled with a
  token. Verified: a real SMS to the owner's number, and a full fake-stall → rule → SMS run locally.
- Templates live in the Voxvalley portal (WhatsApp → My Templates): application_received, document_request, emi_reminder,
  kyc_completed, loan_disbursed, marketing_check_rate, offers_ready, otp_verification. Placeholder counts must match exactly.
- Not built yet: delivery-status webhook (`callbackUrl`) and inbound "STOP" opt-out handling.

---

## Website drop-off recovery: install-link reminders (phases 1-2 built; sending is log-only)

Plan + sign-off: `docs/JOURNEY_RESUME_PLAN.md` / `.docx` / `JOURNEY_RESUME_ONE_PAGE.docx`. Built: phase 1 (server + website) and phase 2 (app
resume). NOT yet: real sending (needs the SMS/WhatsApp templates) and the admin view.
- `JourneyReminder` (migration `20261019120000_journey_reminders`, additive; **not applied to the hosted DB yet**) is armed when a visitor
  verifies their OTP on the website (`websiteAuth.routes.ts` → `armInstallReminder`). It holds the last step (`otp_only | pan_done |
  application_started`), first name from the PAN check (`kyc.routes.ts` → `markPanVerified`), and a reference token used as `/dl?ref=<token>`.
- Website tab pings `POST /api/website/activity` (`website-next/src/lib/activityPing.ts`, mounted by `ActivityPing` in the apply/account layouts).
  5 minutes without a ping = "dropped off at <lastStep>". **The schedule starts at that moment** (`startAt` is reset to the drop time; nothing is sent while the visitor is still active — the first version sent the first message at login, caught on a real run).
- Rules are pure and tested in `server/src/lib/reminderSchedule.ts`: SMS then WhatsApp +30 min at start, +4 h, +8 h, then days 1-7 (20 messages),
  calling hours only, a step far too late is skipped, never two messages < 30 min apart. Stops on install (matched `AppClick` with this ref), app
  login, application at the lender or beyond, do-not-contact (`Customer.currentStage = 'lost'`), or a return to the website (next cycle, max 3).
- Job `install-reminder` (every minute, in `NUDGE_JOBS`) in `lib/installReminder.ts`. **Log-only unless `INSTALL_REMINDER_SEND=true`**: it records
  what it would send in `JourneyReminder.history`. Real sends need Voxvalley settings `installSmsTemplateId` + `installSmsBody` (must contain `{link}`; may also use `{name}` and `{step}`, with `installStepLabels` renaming the steps)
  and `installWhatsapp` `{template, language, placeholders: ['{name}','{link}']}` (`{step}` is also available; `install_app_resume_step` takes name, step, link) (a registered DLT template / approved WhatsApp template).
- `stallSms` / `stallWhatsapp` stand down for anyone with an active reminder (`lib/installReminderGuard.ts`), so no two sequences overlap.
- **Website drop-off SMS (owner, 2026-11-04): all SMS/WhatsApp come from our code; Upshot is for push only.** The install reminder is meant to run
  SMS-only (`install.schedule` rows all `sms`), sending the DLT text "…incomplete at {step}… :{link}" through the OTP Vox project (`installSmsGateway: "otp"`).
  An SMS-only reminder no longer silences the drop-off WhatsApp journey (`reminderSendsWhatsapp`, used by `appDropoff.ts otherSequenceActive`): the two
  run together. Extra step `offers_ready` → "Choosing an offer" (reminder only; the app resume still gets the three old steps), and "already registered
  with the lender" (`failed` + `duplicate`) stops the reminder like a rejection. Upshot's own SMS journeys (Swiftloan_Web / Swiftloan_prod) are still
  live until this is verified; an Upshot journey can only be made Inactive by deleting its campaigns (permanent), so plan the switch-off with the Upshot owner.
- **App resume (phase 2).** `POST /attribution/claim` returns a `resume` block ONLY for a deterministic match (Play referrer / clipboard token; never
  a same-IP guess): reference token, first name, phone, last step (`lib/journeyResume.ts`). `src/components/ResumePrompt.tsx` (mounted in `App.tsx`)
  shows "Okay, continue" / "Take help from agent"; both open `mobile` with the number pre-filled and the consent box UNTICKED (the agent asks before
  ticking it). After OTP, `screens/mobile.tsx` asks `GET /journey/resume` (the authority; the link's hint is used only for the same number) and routes by
  `utils/resume.ts`: `pan_done` → `basic` (step 2) using `GET /kyc/pan/on-file` (masked PAN + prefill, never the PAN; `basic.tsx` then saves with
  `usePanOnFile`); `otp_only` → Home + "Start application?" pop-up; anything else → the normal flow. permissions/About You are skipped for a resumed visitor.
  **Already-installed app, opened from the visitor's link** (`swiftloan://onboard?token=<link reference ID>`): `store.ts` first tries the old lead/agent
  context for that token; if there is none it asks `POST /api/attribution/resume` (public, throttled to 20/min per IP because it returns a phone number +
  first name; same payload as the claim/login) and, if a fresh journey exists and nobody is signed in, shows the same pre-login pop-up ("Okay, continue"
  opens the login with the number filled in, consent unticked). Nothing generates such a link yet: SMS/WhatsApp carry the https `/dl` link.
  **Same-network match (`resume_hint`).** The iOS clipboard hand-off is unreliable (the page must be tapped inside a browser that allows copying, and iOS asks "Allow Paste"), so an install matched only by IP (`ip_window`, exactly one candidate click whose link has a fresh journey) gets `resume: null` plus `resume_hint: true` and `hint_last_step` from `/attribution/claim`: the step reached, but NO phone, name or link reference. The app (`resumePatchFromClaim`, `networkResume()` in `utils/resume.ts`) starts the agent with stage `pre_login_ask_number` (`first_name` null) and the login EMPTY: it says where they stopped and asks for the number; if they say it isn't them it drops the website talk and gives the normal introduction. **No match at all = the normal introduction; the app NEVER asks "did you start something on our website?" as a guess** (that question was removed). After OTP, `GET /journey/resume` (the signed-in account's own journey) decides: real stage if it is theirs, otherwise the network match is dropped. Tests: integration S34/S34b, `__tests__/resume*.test.tsx`.
  **Agent starts by itself (`RESUME_AUTO_AGENT` in `config/voiceFlag.ts`, on).** For a deterministic match (and the `resume_hint` guess) with the voice agent configured,
  `ResumePrompt` shows NO pop-up: as soon as the first screen is up it opens `mobile` with the login EMPTY, sets stage `pre_login_ask_number` (same stage for a network match, with no name) and calls
  `agent.start()`. The agent greets an existing customer, says where they stopped ("step 2") and asks for their mobile number; after OTP `GET /journey/resume` still decides.
  If the agent cannot start (offline / no mic / hung up while connecting) the login gets the number filled and no agent stage (the old "Okay, continue"). Flag off = the two-button
  pop-up as before. Prompt: section F `pre_login_ask_number` (edited locally; paste into Ello by hand).
  The voice agent gets `page_context.journey_resume` (`stage`, `first_name`, `last_step`; no phone). Prompt: section F + a Name Rule exception in
  `prompts/ello-inapp-copilot-prompt.md` (edited locally; paste into Ello by hand).
- **Job scheduling (`nextCheckAt`).** Each `JourneyReminder` row says when it next needs attention (next step due, or the 5-minute idle check);
  `installReminderTick` reads only rows that are due, page by page (migration `20261019130000_journey_reminder_next_check`). The first version read
  the 200 oldest active rows, so newer visitors starved once more than 200 were active.
- **One active run per visitor.** Two concurrent website pings after a drop-off each created their own next-cycle row, so prod sent the same WhatsApp twice. Migration `20261026120000_journey_reminder_one_active` stops existing duplicates (keeps the oldest) and adds the partial unique index `JourneyReminder_one_active_per_user` (`userId` WHERE `status='active'`; migration-only, Prisma cannot express it, so `db push` will not create it — `run.sh` applies the SQL itself). `createReminder` catches the conflict and returns the run that won (promoting an `unverified` one to a normal run). Apply with `prisma migrate deploy`.
- **Tests.** Server integration suite: `cd server && bash scripts/journey/run.sh` (89 checks against a throwaway DB and fake providers, nothing real is sent;
  it blanks the Aurix secret because a website login otherwise calls the lender UAT). Simulator seeds + inspector helper: `server/scripts/journey/`.
  Full report: `docs/JOURNEY_RESUME_TEST_REPORT.md`. Two lessons from it: `trackPost()` used to drop the anonymous `/attribution/claim` (install attribution
  never worked on a fresh install), and both resume endpoints must go through `resumeToWire()` (the app parses snake_case).

---

## Message delivery tracking (WhatsApp / SMS status → admin "Messages")

A gateway 200 only means "queued", so every send is recorded and the provider's later reports are matched to it.
- `MessageDelivery` (migration `20261019140000_message_delivery`, additive; **apply with `prisma migrate deploy` on the hosted DB**). One row per
  provider message id: channel, status (`queued < sent < delivered < read`, or `failed`), phone key, kind (`install_reminder | stall | test | admin`),
  error code/text, and the raw reports received. Pure rules in `lib/messageStatus.ts` (tested): failure words win over success words, `failed` beats
  queued/sent but never delivered/read, a late delivery supersedes an early failure, queued/sent for > 15 min = "stuck". DB side: `lib/messageDelivery.ts`
  (`recordSend`, `applyStatusEvents`, `recordUnparsed`). `whatsapp.ts` / `voxSms.ts` record every send (SMS has no reports: stays `sent`).
- Public webhook `GET/POST /api/webhooks/whatsapp` (`modules/whatsappStatus.routes.ts`): Meta-style `entry[].changes[].value.statuses[]` and flat shapes.
  Auth is the dedicated `WHATSAPP_WEBHOOK_KEY` (query `?key=` or header `x-webhook-secret`; 503 if unset, 401 if wrong). Unreadable or unmatched bodies
  are stored raw and still answered 200, so the first real callback shows what shape the gateway really sends and the parser can be adjusted.
- Callback URL given to the gateway per send: `<PUBLIC_BASE_URL>/api/webhooks/whatsapp?key=<WHATSAPP_WEBHOOK_KEY>` (https only; the Voxvalley
  `callbackUrl` setting overrides it). Without a public https URL no reports can arrive; the admin page says so.
- Admin: `/messages` (`admin/src/app/(dash)/messages`, API `modules/adminMessages.routes.ts`): tiles, filters, stuck/missing-callback callouts, detail panel.
  Account deletion also removes the person's `MessageDelivery` rows. Demo data for screenshots: `server/scripts/journey/messages-demo-seed.mts` (throwaway DB only).

### Local phone test (iPhone on the same Wi-Fi as the Mac; nothing committed, nothing deployed)
- `src/config/build.ts` `DEV_API_BASE = 'http://<Mac LAN IP>:4000/api'` (covers API + tracking; iOS allows it via `NSAllowsLocalNetworking`).
  **Set back to `''` and never commit it.** `server/.env` `PUBLIC_BASE_URL=http://<same IP>:4000` makes the reminder link (`/dl?ref=`) reachable from
  the phone; remove it after (an https value is needed for the WhatsApp delivery callback). The Mac's IP: `ipconfig getifaddr en0`; it changes with the network.
- Journey: verify the number + PAN on the local website (`website-next`, :4002, talks to :4000), stop for 5 minutes, then open
  `http://<IP>:4000/dl?ref=<token from JourneyReminder>` in Safari on the phone (copies the clipboard token, goes to TestFlight), delete any installed copy
  first (the install claim runs once per install), then launch the dev build from Xcode: pop-up → OTP → step 2. Templates to register for real sends:
  `docs/JOURNEY_RESUME_TEMPLATES.md`.


---

## Admin Timings (timings and limits changed without a deploy)

Super admins change waits, windows, lifetimes and limits in **Admin → Timings** (`admin/src/app/(dash)/timings`; the in-app help bubble
timings stay on **App Config**). Plain admins can look, not save. Every save/reset goes through `auditAdmin`.
- **Precedence: admin override (`PlatformSetting` row) > env variable > built-in default.** The registry is `server/src/lib/timings.ts`
  (pure: key, section, kind, min/max, default, env fallback, validation); `timingsStore.ts` is the DB side (cache refreshed every 30 s and on save,
  started in `index.ts` before the jobs). Code reads synchronously: `timing.num('install.idleMinutes')`, `timing.bool(…)`, `timing.minutesMs(…)`.
  **Add a setting = one entry in `TIMINGS` and replace the constant at its use site**; the admin page renders from `GET /api/admin/timings`.
  A stored value that breaks its own rules is ignored (falls back), so a bad row can never take a flow down.
- API: `GET/PUT /api/admin/timings`, `DELETE /api/admin/timings/:key` (`modules/adminTimings.routes.ts`). A save is all-or-nothing and returns
  per-field `errors`. Migration `20261022120000_admin_timings` (additive: `PlatformSetting` + three `AppConfig` columns).
- Install reminders: the message schedule is an editable list of `{channel, afterMinutes}` rows counted **from the drop-off** (never at login).
  `install.sendEnabled` (admin switch; env `INSTALL_REMINDER_SEND` only sets the starting value) + `install.allowedNumbers` (test list: when set, only
  those numbers are messaged; the rest are recorded as `skipped: not on the test-number list`). The job is throttled by `install.jobEveryMinutes`.
  Steps skipped for being too late are consumed, never replayed later. Rules take a `ScheduleConfig` (`reminderSchedule.ts`).
- Others: calling hours (`calling.windowStart/End`, minutes after midnight IST, overnight allowed), lead-call delays/retries, OTP validity/resend
  window, website session / access-token / admin-idle lifetimes, install-link click life + IP window, offers reuse window, referral eligibility,
  PAN daily limit, website ping interval (returned to the page by `POST /website/activity` as `pingEverySeconds`), app bubble start/rotate/snooze.
- Tests: `server/src/lib/timings.test.ts` (registry), `reminderSchedule.test.ts` (custom schedules), `__tests__/nudgeTimings.test.ts` (app),
  `website-next/src/lib/activityPing.test.ts`, and integration S90–S114 in `server/scripts/journey/integration-suite.mts` (admin API auth/validation/
  save/reset/audit, and each setting changing real behaviour). Suite is now 114 checks.
- Known, pre-existing: `admin/src/components/Shell.tsx` reads the role from localStorage while rendering, so the super-admin-only nav items cause a
  dev-mode hydration warning (also on App Config / Audit Log). Harmless; fix by deferring `getAdmin()` to an effect.

---

## "You applied with <lender>" messages (`server/src/lib/lenderNudge.ts`)

Lenders do not report status back (the `handoff` status only ever comes from their webhook), so after someone taps Apply we say only what is true and point to
the app: "you applied with <lender>, install the SwiftLoan app to track it". Never claim under review / approved.
- **One sequence per `LenderApplication`** (`LenderNudge` table, migration `20261023120000_lender_nudges`). The job (`lender-nudge`, every minute, throttled
  by `install.jobEveryMinutes`) ARMS them itself from recent lender applications (no edit to the apply route; website and app both covered). Not armed for
  someone already in the app (`in_app`), a review phone, a person with no website link to carry (`no_link`), or an application older than `applied.maxAgeHours`.
  The link is the visitor's own `JourneyReminder.token` (`/dl?ref=`), so install attribution and app resume work as before.
- **Several lenders:** each lender gets its own sequence naming that lender. A message that would follow ANOTHER lender's message to the same person by less
  than `applied.minGapMinutes` (60) waits (`crossLenderWait`); one lender's own steps keep exactly the schedule's spacing (an earlier version applied the
  gap to a lender's own steps too and delayed its SMS; the integration suite caught it).
- **Stops** on install (matched `AppClick`), app login, do-not-contact, or that lender application becoming `rejected`/`disbursed`/`closed` (or deleted).
  `under_review`/`approved`/`handoff` keep going. Stuck-stage nudges stand down while one is active (`hasActiveInstallReminder`).
- **Install reminders now stop at Apply.** `JourneyReminder` used to stop only when the application reached `handoff` (lender webhook), so someone who had
  applied still got "your application is incomplete". `stopReasonFor` now also stops on ANY `LenderApplication` for the user (`application_finished`).
- Own send switch `applied.sendEnabled` (Admin → Timings, **off by default**: log-only, same guard rails as the install reminders, shares the
  `install.allowedNumbers` test list). Templates: `appliedWhatsapp` (default `loan_applied_install_app`, **awaiting Meta approval**), `appliedSmsTemplateId` +
  `appliedSmsBody` (blank until the DLT template exists); texts in `docs/JOURNEY_RESUME_TEMPLATES.md` §5. Sends are recorded as kind `applied_nudge` (Admin → Messages).
- Tests: `lenderNudgeRules.test.ts` (pure) and integration S115–S141 (arming, sending against fake providers, multi-lender gap, stops, safety, handover).
- **Step names in the install messages** (`DEFAULT_STEP_LABELS`) name the step they are STUCK ON, since the sentence reads "incomplete at <step>": mobile verified → "PAN verification" (website step 1), PAN done → "Basic details" (step 2), application row exists → "Finding offers" (step 3). They used to name the last step FINISHED ("Mobile verification" / "Pan verification" / "Application"), which read one step behind. Prod can override with `installStepLabels` in Configs → Voxvalley without a deploy.
- **Lean default schedules (DPDP / TRAI-DLT: contact proportionate to the purpose).** The install reminder is now 5 messages over a week (WhatsApp 10 min,
  SMS 4 h, WhatsApp 1 day, SMS 3 days, WhatsApp 7 days; never more than 2 on the first day), 2 runs per visitor (was 20 messages, 3 runs). "You applied with
  <lender>" is 2 WhatsApp messages (10 min, next day) per lender. All editable in Admin → Timings; a value already saved in `PlatformSetting` (e.g. prod's old
  20-message schedule) overrides the new default until reset. `reminderSchedule.test.ts` and integration S01-S89 pin the ORIGINAL 20-message pattern on purpose
  (it exercises every rule branch); S90+ run on the real defaults.
- **Asked for an OTP but never entered it** (`armUnverifiedReminder`, called from the website `/otp/request` and, since 2026-11-04, the app's `/auth/otp/request` too (Android + iOS; an app
  verify ends it through the `app_login` stop)).
  `JourneyReminder.unverified` (migration `20261023130000_journey_reminder_unverified`), step `otp_requested` → label "OTP verification", name "there". Its own
  short schedule (`install.unverifiedSchedule`: WhatsApp 10 min, SMS 1 day), switch `install.unverifiedEnabled`, ONCE per number ever (a number that already has any
  reminder is skipped) because the number is unproven: anyone can type any number. Entering the code later stops it (`verified`) and starts the normal run with the
  SAME cycle number. Still gated by `install.sendEnabled` and the test-number list. **Not built yet (needed before a wide rollout): STOP/opt-out handling for
  WhatsApp and SMS replies, and an NCPR/DND scrub for SMS.**


---

## Lender's own words, admin only (`LenderApplication.lenderNote`)

KFT's status push carries `journey.reason` ("Unknown error." …). It used to be dropped unless it held a decision word, so an application stuck at a
lender step looked like a normal "In progress" (app: In Progress / Applied; admin: handoff). `lib/lenderNote.ts` now keeps it in
`LenderApplication.lenderNote` + `lenderNoteAt` (migration `20261028130000_lender_application_note`, additive and idempotent; apply with `prisma migrate deploy`).
- **NOT `failureReason`**: the customer app shows `failureReason` in red on the status screen, whatever the status. `lenderNote` is omitted from EVERY query by
  default (`lib/prisma.ts` `omit.lenderApplication`, also through `include`), so no customer payload can carry it; the admin reads it only through an explicit
  `select` / `omit: { lenderNote: false }` (`attachLenderNotes` puts it on each applied offer for `/admin/loans/:id` and `/customers/:id`; the user profile adds it to
  the "Applications across lenders" rows).
- Rules (`lenderNoteChange`, pure, tested): a non-empty, non-benign reason is stored as `"<reason> (at <step>)"` (300 chars max); the same text again does not move
  `lenderNoteAt`; an event with no reason leaves it; the lender moving on (under review / approved / disbursed / closed) clears it. It is recorded whether or not the
  status moves, and never fails the webhook. Shown in admin as an amber "Lender note" box on the lender timeline (`LenderTrack`).
- Not backfilled: a reason KFT sent before this shipped was not stored anywhere; it appears when the lender pushes again.
- Tests: `lib/lenderNote.test.ts`, and `cd server && DATABASE_URL=<throwaway> tsx scripts/journey/lender-note-check.mts` (12 checks, needs a server on :4020).

---

## Test numbers (QA sign-in on the production build)

Admin → **Test numbers** (`admin/src/app/(dash)/test-numbers`, API `/api/admin/test-numbers`, `modules/adminTestNumbers.routes.ts`) lists phone
numbers (table `TestLoginNumber`, migration `20261027120000_test_login_numbers`, additive; apply with `prisma migrate deploy`) that sign in to the
app/website with ONE shared code, env `TEST_LOGIN_OTP` (exactly 6 digits; unset = off). Super admins change the list; every change is audited.
- `lib/testLogin.ts`: the code is honoured ONLY for a listed, **active** number (unlike `DEV_MASTER_OTP`, which signs in any number), so it is safe in
  prod. No cache: removing/switching off a number takes effect on its next sign-in. The code is env-only, never returned by the API or shown in admin.
- Wired in `authSession.ts`: `createOtp` skips the SMS + OTP row for a listed number; `verifyOtpAndLogin` accepts the shared code. Not wired into the
  website lead-phone proof (`otp.ts verifyPhoneOtp`), on purpose.
- NOT a sandbox (unlike the store-reviewer account): PAN checks, lender calls and the one-Revasure-lead-per-number allowance are real. Install/lender
  reminders are not suppressed for these numbers either.
- Tests: `lib/testLogin.test.ts`; also run against a throwaway DB on 2026-10-27 (add/duplicate/invalid/role gate, listed vs unlisted vs switched-off).


---

## "You dropped here" messages for website AND app (phase 1 built; log-only)

Plan + sign-off: `docs/APP_DROPOFF_PLAN.md` (step list: `docs/JOURNEY_STEPS_TO_TRACK.md`). Built: rules, table, job, timings. NOT yet: message
real sending (templates await Meta / Vox delivery), admin view, retiring the overlapping stuck-stage SMS rules, a follow-up list for "no offers".
- **Where someone stopped is READ from data both channels already write, not from new events** (`lib/dropoffSteps.ts` `deriveDropoff`, pure and
  tested): `User.panOnFile` → `pan_verified`; a `LoanApplication` in draft/pan_pending/prequalifying → `application_filled`; `rejected` (with
  `prequalifyReason`) → `rejected`; `offers_ready` with offers and no lender application → `offers_not_applied`; a `LenderApplication` →
  `applied` (the "you applied" sequence owns it); `failed` is a technical error and is NEVER messaged as "no offers". Step 3 (skip/continue) saves
  nothing, by design. The website and app agree because only stored data decides, not the channel.
- **Link rule** (`includeAppLink`): the app link (`/dl?ref=<token>`) goes to someone NOT in the app yet (`alreadyInApp`), whichever page they dropped
  from; someone already in the app gets none; the "no offers, our team will call you" message never carries it.
- **Table `AppDropoff`** (migration `20261027130000_app_dropoff`, additive; apply with `prisma migrate deploy`, partial unique index = one active run
  per person, migration-only like `JourneyReminder`). Job `app-dropoff` (every minute, in `NUDGE_JOBS`, `lib/appDropoff.ts`) arms a run for people who
  reached a messageable step in the last `dropoff.maxAgeHours` (24), at most one run per person per drop point per 14 days, ends a run the moment the
  person moves on / applies / goes do-not-contact (armed AND ticked), and never overlaps the website install reminder or a "you applied" sequence.
- **Admin → Timings** (`dropoff.*`): `dropoff.sendEnabled` (**off**: the job only writes what it would send into the row's `history`),
  `dropoff.schedule` (default WhatsApp +30 min, SMS +1 day, WhatsApp +3 days, counted from when they reached the step), `minGapMinutes`, `maxLateHours`,
  `maxAgeHours`; it shares the test-number list (`install.allowedNumbers`) and job throttle with the install reminders.
- **Message texts** (WhatsApp only; owner said ignore SMS for now): shipped defaults in `dropoffSteps.ts` `DEFAULT_DROPOFF_MESSAGES`, merged UNDER the Voxvalley setting
  `dropoffMessages` one link-variant at a time (saved wins; a blank `template` switches that variant off), so new defaults reach environments that already saved the form.
  Approved templates used (Marketing is fine; Meta decides the category, docs/JOURNEY_RESUME_TEMPLATES.md §6): `continue` → with link `install_app_resume_step`
  ({name},{step},{link}), without `dropoff_continue_app` ({name},{step}); `apply_offers` → with link `offers_ready` ({name},{offerCount},{ref},{link}), without
  `dropoff_apply_offers_app` ({name}). Placeholder count and order must match the template. Tokens: `{name}`, `{step}`, `{link}`, `{ref}`, `{offerCount}`.
  **`no_offers` is deliberately NOT a default**: its approved text (`dropoff_no_offers_callback`) promises a call. The call now exists (next bullet), but keep the message off
  until the call is switched on and the wording says the SwiftLoan assistant (not "a team") will call. Until then it is recorded as skipped ("whatsapp template not configured"). Turn it on by saving
  `no_offers.whatsapp.noLink = {"template":"dropoff_no_offers_callback","placeholders":["{name}"]}`.
- **"No offers" follow-up CALL** (`lib/noOffersCall.ts`, run from the end of `appDropoffTick`, isolated so a failure never stops the messages): the existing Ello
  `leadCallback` agent (`placeCall`, no new agent) rings a person whose lookup found no offers, once, `dropoff.noOffersCallDelayMinutes` (2; was 45) after they got none.
  Own switch `dropoff.noOffersCallEnabled` (**off**: records one "would call" entry in the run's `history`, nothing is dialled); it ALSO needs the master `calls.nudgeEnabled`
  and respects `calls.allowedNumbers`, calling hours, do-not-contact and `calls.quietAfterMessageMinutes` (a logged/sent WhatsApp before it counts, so ticks closer than that wait).
  The `OutboundRequest` (kind `no_offers_call`, key `noffers:<run id>`) is claimed BEFORE dialling; one call per person ever; a failed dial is recorded and NOT retried; a "would call" entry
  does not count as a call, so switching it on later still rings people who were only logged. Context sent to the agent: `reason: 'no_offers_followup'`,
  `no_offers_reason` = `already_registered` | `no_match` (the lender's word "duplicate" never reaches the agent), stall reason/channel. Prompt branch "G. No offers found" in
  `prompts/ello-outbound-prompt.updated.md` (edited locally; **paste into Ello by hand before enabling**).
- **Per-stage schedules (Stage outreach → a stage → "Timing for this stage").** The website install reminder and the drop-off messages each have ONE shared schedule (Admin → Timings: `install.schedule`, `dropoff.schedule`); a stage
  can now have its own copy instead. Stored as Timings settings `install.schedule.<stage>` (stages `otp_verified`, `eligibility_started`) and `dropoff.schedule.<stage>` (`eligibility_started`, `offer_viewed`), group `stage` (not a tab on the
  Timings page; edited on Stage outreach through the same `/api/admin/timings` API). Their default is a copy of the shared default (so every default stays valid); a stage USES its own only when an admin SAVED one (`hasStageSchedule` / `stageScheduleRows`
  in `timings.ts`), otherwise the shared schedule, exactly as before. Pure map in `lib/stageSchedules.ts` (website step / drop-off status → stage). Read in two places: `installReminder.ts configFor` (by the reminder's last step) and
  `appDropoff.ts dropoffConfigFor` (by the run's status). Only the schedule is per stage: the gap between messages, "skip if too late", "how old is too old" and the sending switches stay shared; "asked for a code but never entered it" already has its own
  schedule and "you applied" is a single stage. A run that is already waiting keeps its next check time, so a changed schedule applies from that next check (same as editing the shared one). Tests: `stageSchedules.test.ts`, `timings.test.ts`
  (per-stage section) and `scripts/journey/stage-schedule-check.mts` (the real jobs; part of `run-dropoff.sh`).
- **Where the WhatsApp pieces live (after the tab restructure).** Configs → **WhatsApp (Vox)** is the Vox integration only (`integrations/WhatsAppVox.tsx`): **Connection** (project, sender, token;
  the provider card without the message JSON, so it can never overwrite a fresh edit), **Templates** (the Vox template library) and **Send a test**. *What* is sent and *when* is set up on Configs → **Stage outreach**: under each
  stage, "What we send at this stage" (the drop-off, install-reminder and "you applied" messages: template, language, category, variables; `components/StageSequence.tsx` + `components/whatsapp/MessageSetup.tsx`; server
  `lib/whatsappCatalog.ts`, `GET|PUT|DELETE /api/admin/whatsapp/catalog`) and "Timing for this stage" (the Timings settings that belong to that stage, edited with the SAME editors as the Timings page,
  `components/timings/TimingControls.tsx` + `lib/timingsEdit.ts`; which stage owns which message/setting is the pure map `admin/src/lib/stageSequences.ts`, unit-tested). A setting shared by several stages says so ("Also used by …").
  Calling hours, login times and limits that belong to no stage stay on the Timings page. What was SENT is the sidebar **Messages** page (below).
- **Sent messages** (the sidebar **Messages** page, `components/whatsapp/SentMessages.tsx`, with its delivery warnings and tiles above): ONE table of every WhatsApp message we sent: When, To (number + name), Template, the filled-in Message, Triggered by (job, step reached, since when, which
  message of the sequence), Delivery (Delivered/Read/Sent/Queued/Failed/No report) and a one-line Status; click a row for the event timeline, the values and the Vox id. Filters: status, trigger, template, date range, and a
  search by mobile number. API: `GET /api/admin/messages` (now with `template`, `range=24h|7d|30d` and each row enriched with `name`, `text`, `variables`, `language`, `category`, `trigger`) and `GET /api/admin/messages/facets`.
  What makes it possible: every send now stores `MessageDelivery.meta` = `{ language, category, placeholders[], trigger: { by, stage?, since?, step? } }` (migration `20261027140000_message_delivery_context`, additive and
  idempotent; apply with `prisma migrate deploy`), set from `sendWhatsAppTemplate` (`track.trigger` is passed by drop-off, install reminder, "you applied", stuck-stage and the admin send). The Message column needs the template TEXT
  to be recorded in the Templates tab (`{{n}}` filled from the stored values); until it is, the row shows the values sent. Messages sent before this column existed show "Not recorded".
- **Built on the `feat/admin-dashboard-improvements` branch's rules (Veerendra).** Stage outreach is the one place that says what goes out at each stage and when: its own stuck-stage follow-ups plus (added here) the
  drop-off / reminder / "you applied" messages and their timings for that stage. The "no offers" WhatsApp is their eligibility notice (`lib/offersNotice.ts`, Stage outreach → "When the eligibility check returns no offers"),
  not a drop-off message (my parallel row was removed); my Ello no-offers CALL (`no_offers_followup`, own switch, off) stays and is labelled on their Calls page (`admin/src/lib/calls.ts` + server `callFilters.ts`; their test requires
  every call reason to have a label). Their template catalogue (`lib/whatsappTemplates.ts`, all written as Utility) shows in the Templates tab as **Proposed** next to the recorded ones. **Category:** Stage outreach saves each stage
  template's category (`categoryForTemplate`: what the Templates tab records as Meta's decision, else the catalogue's) and the sender passes it, so a Utility template chosen there goes out as Utility, not as the card's single default.
- **Templates tab = the team's own template library** (`lib/voxTemplates.ts`, 15 tests; `GET /api/admin/whatsapp/templates`, `PUT|DELETE …/templates/:name`, super admin to change). It is a RECORD of the
  templates that exist in Vox/Meta (name, language, category, approval status, text with `{{1}}…`, note), added by hand with **+ Add template**; adding one does NOT create it in Vox, and removing one does
  not delete it in Vox. Stored as `templateLibrary` in the Voxvalley settings (hidden from the Connection card so it is never overwritten). The first read fills it once from `STARTER_TEMPLATES` (our notes of
  27 Oct 2026, to be checked against Vox). Nothing is pulled from Vox: its Templates API (`…/templates/getTemplates`) answers 401 to the token that sends fine (probed 27 Oct 2026), so a live list is not possible
  until Vox enables it. The tab merges the library with the templates the messages use: a template a message uses but nobody added shows "Not added yet"; flags: a message's own category that differs from the
  template's, and a template in use that is recorded as not approved. The message editor has a "Pick from your templates" list (fills name, language, category) and warns when the template text's variable count
  differs from the message's.
- **Per-template category.** `category` (UTILITY | MARKETING | AUTHENTICATION) is stored on each template entry and sent as `messageCategory` with THAT template
  (`sendWhatsAppTemplate({category})`, passed by drop-off, install, applied and stuck-stage); the card's `messageCategory` is only the fallback. Before this every send carried
  the card's single category, so a Utility template went out labelled Marketing. Also fixed: a saved `recipientPlus` of the text "false" now really drops the `+`.
- `hasActiveInstallReminder` (stuck-stage SMS/WhatsApp stand-down) counts an active drop-off run only while `dropoff.sendEnabled` is on, so log-only never silences them.
- Tests: `lib/dropoffSteps.test.ts` (pure rules, defaults, merge) and `cd server && bash scripts/journey/run-dropoff.sh` (throwaway DB, nothing real sent): `dropoff-check.mts` (13 log-only job checks) then `dropoff-send-check.mts` (the REAL send path against a fake local Vox server: exact template, placeholder order, link rule), then `dropoff-call-check.mts` (the no-offers call against a fake local Ello server: switches, test list, once per person, quiet gap, calling hours, no "duplicate" wording).
  Known and pre-existing: `scripts/journey/run.sh` ends with a lender-partner foreign-key message after all 155 checks pass (same on the untouched code).

---

## Website web push (Upshot token for the website)

Built, **off by default** (`NEXT_PUBLIC_UPSHOT_WEB_PUSH=true` turns it on). `lib/webPush.ts` calls `upshot.subscribePush()` at two moments:
the "Send OTP" tap (`apply/page.tsx`, before) and OTP accepted (`apply/verify/page.tsx`, after). The browser prompts only while permission is
undecided, so the second ask only reaches a visitor who dismissed the first; Allow/Block are never asked twice. `init` keeps `subscribePush:false`
(true = prompt on first page load). The SDK registers `./upshot-service-worker.js` relative to the CURRENT page, so `next.config.js` serves
`public/upshot-service-worker.js` from every path. **Before enabling:** save the Firebase sender id / key in Upshot (Push Settings > Web) and replace
that file (a minimal placeholder that shows notifications but reports nothing to Upshot) with Upshot's own; the docs also list `config.js` (gcmAPIKey)
and `manifest.json` (gcm_sender_id) at the site root. Safari on iPhone only allows web push for a site added to the Home Screen. Not tested in a browser.

---

## Stage outreach: one timeline per stage (screens only)

Configs → Stage outreach shows, for each journey stage, ONE time-ordered list: the stuck-stage rules plus the steps of the message jobs that run at that
stage (website reminders, drop-off messages, "you applied", the no-offers call). `admin/src/lib/stageSequences.ts` (pure, tested) says which jobs belong to
which stage; `components/StageTimeline.tsx` renders and edits them (saves through the same `/api/admin/timings`). **The sending jobs are unchanged**: it is
only where the settings are edited. Schedules, their rules (gap / how late / how old / idle) and the no-offers call delay are edited on the stage and are hidden
from the Timings page (`isStageTimingKey`); Timings keeps what applies to every stage (`*.sendEnabled`, test list, calling hours, call limits, login times, limits).
A rule and a job both live within 15 min of each other on one stage shows a "Close together" warning (the two systems do not know about each other).

---

## Stage outreach: App and Website flows (separate steps, separate rules)

Configs → Stage outreach has an **App** tab and a **Website** tab, each listing the real steps in order (`FLOW_STEPS` in `server/src/lib/stageOutreach.ts`, returned
as `flows` by `GET /api/admin/stage-outreach`; the admin maps them with `admin/src/lib/stageFlows.ts`). A step is a plain-words name for a stage (journey event), so
templates, schedules and rules stay stored under the stage key. **Basic details and More details are one step** on both sides.
- **Sides on rules.** `StallRule.surface` (`all` | `app` | `website`, default `all`; migration `20261028120000_stall_rule_surface`, additive and idempotent; unique key is
  now trigger + expected + channel + surface). `evaluateRule` counts only trigger events from that side (`surfaceFilter` in `stallRules.ts`: website = event channel
  `website`, app = anything else); moving on from EITHER side still counts as moving on. Existing rules are `all`, so nothing changed until someone picks a side.
  A follow-up added on a tab is created for that side; one for `all` shows on both tabs with an "App and website" label.
- **Which side an event came from.** Both front ends call the same API, so routes used to tag every event `app`. The website now sends `X-SwiftLoan-Surface: website`
  from `authFetch` (`website-next/src/lib/session.ts`); `surfaceOf(req)` (`server/src/lib/surface.ts`) reads it (no header = app). The website also records the two events it
  never had: **application started** when its PAN is verified (the app's Basic details screen opens right after PAN, so both mean "on Basic details") and **offers viewed**
  when it first loads an application's offers. Before this, a website visitor could never satisfy an "offers viewed" rule.
- **Still shared across both sides:** the WhatsApp/SMS template and schedule stored per stage (`stallTemplates`, `smsTemplates`, `install.schedule.<stage>` …). Splitting those
  per side is a separate step.
- Tests: `server/src/lib/{surface,stageFlows}.test.ts`, `admin/src/lib/stageFlows.test.ts`, and `cd server && bash scripts/journey/run-stage-surface.sh` (throwaway DB: builds the
  previous schema, applies the migration, checks `db push` has nothing left to change, then runs the engine check).

---

## SMS credentials: sending SMS as the OTP project (`smsUseOtpCredentials`)

WhatsApp is on one Vox project (the one in the Voxvalley integration, `PRJ…926983001`) and the **login OTP SMS** on another (env `VOX_PROJECT_ID`, `VOX_AUTH_TOKEN`; sender GMPE).
The marketing/nudge SMS sender (**PTSLA**), its DLT templates and the SMS route are on the **OTP project**, so Vox refuses SMS sent as the WhatsApp project
(`Error mapping routing strategy`, "No senders are available"). Setting `smsUseOtpCredentials: true` in the Voxvalley settings makes `lib/voxSms.ts` send SMS with the OTP
project's token and ID (`lib/smsCredentials.ts`, pure and tested; falls back to the integration's own pair if the env pair is incomplete, never mixes them). WhatsApp is untouched.
Default is off, so nothing changes until it is set. The OTP itself (`lib/sms.ts`) is a separate env-driven path and requests no delivery receipts (`VOX_DLR_URL` unset).

---

## Voice transport: WebSocket (default) or WebRTC (experiment)

`src/voice/index.ts` picks the transport at startup: `globalThis.SWIFTLOAN_VOICE_TRANSPORT = 'webrtc'` (set in the gitignored
`voiceCredentials.local.js`) uses `transports/webrtc/WebRTCAgent` (a subclass of `ElloAgent`, so it shares all the app-level behaviour);
anything else keeps the stable WebSocket `ElloAgent`. Tested working on a Redmi (tools, transcripts, a full application by voice).
Release builds use STUN only unless `globalThis.SWIFTLOAN_ICE_SERVERS` supplies a TURN relay (the free public relay is debug-only);
iOS, mobile data and echo on a loudspeaker are still untested. Details and the open list: `src/voice/transports/webrtc/README.md`.
Dev builds expose `__ello.start(phone?) / stop() / status() / introduced() / callTool()` for driving a call from the Metro inspector.

---

## "Why did you stop?" calls (stuck-stage voice rules, `lib/stallRules.ts`)

The `CALL — …` stall rules (Admin → Configs → Stage outreach, seeded **disabled**) ring a person who started a step on the website or in the app and
did not finish it; the agent (`app_dropoff_followup`, prompt section B) asks why they stopped and whether anything went wrong. Three global settings
(Admin → Timings → Calls, pure rules in `lib/stallCallLimits.ts`, tested): `calls.stallMinStuckMinutes` (120: a call never goes out sooner than 2 h after
they stopped, whatever the rule's own wait), `calls.stallMaxStuckHours` (24: the backlog is never called), `calls.stallDailyLimit` (3 per India day, newest
first, 0 = none). Still gated by the master switch `calls.nudgeEnabled`, the call test-number list, calling hours, the quiet gap after a message, a
24 h per-phone cooldown and 2 calls per person ever. The call context's `stall_help` starts with `STALL_WHY_ASK` (`callContext.ts`). Not covered: the
"no offers" call has its own job (`noOffersCall.ts`).

---

## The ONE WhatsApp journey (owner's decision, 2026-11-02): stopped → +30 min → 7 AM daily for a week

The drop-off job (`lib/appDropoff.ts`) is the only WhatsApp sender; everything else on WhatsApp is to be kept OFF (website install reminder `install.sendEnabled`,
"you applied" `applied.sendEnabled`, the unverified-OTP run `install.unverifiedEnabled`, the `WHATSAPP — …` stall rules). The generic "every user, every day" job built earlier
that day was removed. App and website are one journey because the state is read from stored data and the clock from the last ACTION anywhere.
- **Clock = last action**, not when a step was saved: `lastActivityFor()` = max of the latest `ActivityEvent.ts` (app screens/events), `JourneyReminder.lastSeenAt`
  (website "still here" ping) and `Customer.lastActivityAt` (journey events). A person counts as stopped after `dropoff.idleMinutes` (5) with no action; the run's
  `startAt` is the last action itself, so `dropoff.schedule` (default ONE row: WhatsApp +30 min) sends 30 minutes after they stopped. Arming candidates also include
  anyone with an activity row or ping in the last `dropoff.maxAgeHours`.
- **Coming back** (`lib/dropoffDaily.ts returnVerdict`, pure): a newer action before any message = the clock restarts from that action once they are idle again
  (history entry "clock restarted"); a newer action after a message = the run stops (`returned`) and a fresh run may start when they stop again (the 14-day
  one-run-per-step rule ignores runs that ended with `returned`). Checked at arming and again on every due run.
- **Then 7 AM daily for 7 days**: `dropoffConfigFor(status, base, startAt)` appends `dailyRows()` — one WhatsApp at `dropoff.dailyAt` (420 = 7:00 IST) each day for
  `dropoff.dailyDays` (7), as minutes-after-startAt rows, so the ordinary schedule engine (gap / too late / calling hours) runs them unchanged. A run that is already
  waiting keeps its next check time. The template per step is unchanged (`DEFAULT_DROPOFF_MESSAGES`; SMS rows are not part of the journey).
- **Only the customer's own channels are activity** (`journey.ts isCustomerAction`: `website` / `app`). `Customer.lastActivityAt` and the mirrored
  `ActivityEvent` used to be bumped by our OWN events (`nudge_sent`, `stage_stalled`, calls): on the 2026-11-02 deploy that made a stall SMS look like
  "the customer came back", re-armed 104 weeks-old "no offers" drop-offs and sent 91 `dropoff_no_offers_callback` WhatsApps before it was stopped (sending
  paused, no calls went out, the runs were deleted). Now system events do not touch `lastActivityAt` and mirror as `eventType: 'system'`; `lastActivityFor`
  reads only customer-caused rows (`SYSTEM_EVENT_NAMES` excluded for old rows); and arming requires BOTH the step and the last action to be inside
  `dropoff.maxAgeHours`. Test: `journeyActivity.test.ts`.
- **"Number verified, stopped before the PAN" is a journey step too** (owner, 2026-11-03): `DropoffStatus` `otp_verified` (since = latest `otp_verified`
  journey event, website or app; `loadSnapshot` reads it), messageable, message kind `continue` with step label "PAN verification" (`dropoff_continue_app` /
  `install_app_resume_step`), stage `otp_verified` (own schedule key `dropoff.schedule.otp_verified`; Stage outreach shows the drop-off job on that stage for
  both tabs). Arming candidates include recent `otp_verified` events. The 8 PM call brief covers it ("verified their mobile number → verify their PAN").
- `otherSequenceActive` now only yields to the install reminder / "you applied" sequence while THEIR switch is on, so a log-only run never silences this journey.
- Tests: `dropoffDaily.test.ts` (daily rows, return rules); the pure drop-off rules in `dropoffSteps.test.ts` are unchanged.

## The website "Yes, call me now" pop-up is gone (2026-11-02)

The owner removed the callback-consent pop-up: every verified website enquiry is called automatically, once, `calls.leadFollowupMinutes` (60) after it
(`lib/leadCaller.ts`, job `lead-autocaller`), with no yes/no asked. Removed with it: `lib/immediateCallback.ts` + job `immediate-callback`, `POST /api/website/callback`,
settings `calls.firstDelaySeconds` / `calls.retryMinutes` / `calls.maxAttempts` (`calls.declineFollowupMinutes` renamed to `calls.leadFollowupMinutes`), the website
`CallbackModal` / `submitCallbackChoice` / `callback*` strings. The `Customer.callback*` columns and the `callback_requested` / `callback_declined` journey events stay
(additive schema; history), and the `immediate_callback_optin` call reason keeps its label for old calls.

## Deploy seed never overrides an admin-saved integration setting (2026-11-02 incident 2)

`prisma/seed.integrations.ts` runs on every prod deploy (`deploy-prod.yml`) with the box's `~/secrets/server.env`. It used to let a non-empty env value
override a saved setting, so the box's `ELLO_WEBHOOK_URL=http://13.232.60.204:4000/…` overwrote the admin's `https://api.swiftloan.ai/…` on each deploy and
every no-offers call after the deploy failed (`webhookUrl must be https://`). Now env values only FILL IN settings that are not saved yet. The box env was also
corrected to the https URL (backup `server.env.bak-<ts>-pre-https-webhook`). Also fixed: `noOffersCall.ts` wrote `error` instead of `lastError` on a failed
claim, so the write was rejected and failed claims stayed `sent`.

**Second lesson from the same day:** the first clean-up deleted only runs armed AFTER the fixed deploy; the OLD container kept arming between the clean-up
and the deploy (178 runs), and the 7 AM dailies then sent 118 more `dropoff_no_offers_callback` messages. When a bad arming rule is fixed, delete every run
armed before the fix is RUNNING, not just those armed after.

## Per-person limits live in Admin → Timings → "Per-person limits" (2026-11-03)

Owner's rule: anything that is a number or a switch is set in Admin, never in code or env. The limits that were env variables / constants are now registry
entries (group `limits`; the old env names stay as fallbacks, so nothing changes until an admin edits): `limits.phoneCooldownHours` (24; one dialler-wide gap,
read by the enquiry, stuck-step and evening callers), `limits.stallCallsPerPerson` (2), `limits.noOffersCallsPerPerson` (1), `limits.dropoffRerunDays` (14),
`limits.stallWhatsapp{CooldownHours,PerPerson,MaxAgeHours}` and `limits.stallSms{…}` (24 / 3 / 24), plus `calls.leadAutocallEnabled` (env `LEAD_AUTOCALL_ENABLED`).
0 on a per-person count = no limit. What is deliberately NOT a setting: which stored states count as a journey step, which columns mean "the customer acted",
batch sizes per tick, call-reason labels — those are logic, and changing them is a code change.

## Outbound agent prompt rules (owner, 2026-11-03): no language question, Hindi default, transfer only on confirmation

`prompts/ello-outbound-ruby-prompt.md` (local only; the owner pastes it into Ello): Ruby never asks "which language do you prefer". She opens in
`{{lead_language}}` — new briefing variable from `callContext.ts spokenLanguageLabel(User.voiceLang, User.lang)` (what they spoke to the agent before, else the
app language; documented in `stageOutreach.ts VARIABLE_INFO`) — else the language the history shows, else **Hindi**. She switches only on an explicit request or a
whole reply in another language twice, never on a single word, a name, a number or garbled audio, and never flips back. **Transfers:** never on her own; only when
the customer asks for a person/support AND answers a clear yes to "Shall I connect you to our support team now?"; otherwise a callback is noted. Prompt stays under
Ello's 5,000-token limit (~3,530 words).

## "Why did you stop?" at 30 min, and "you left this 2 days ago" calls

- **Stuck-stage CALL rules now default to 30 minutes** (`calls.stallMinStuckMinutes` 30, every seeded `CALL — …` rule `delayMinutes` 30). Seeds only insert missing rules,
  so on prod each existing rule's wait is changed on Stage outreach (and the rules switched on there); the daily cap `calls.stallDailyLimit` (3) must be raised for a
  real rollout. The agent asks why they stopped and `report_call_outcome` stores it on `CallAttempt.summary` (the Ello agent must have that tool configured on the dashboard).
- **Drop-off call on the following evenings** (`lib/inactiveCall.ts`, rules `inactiveCallRules.ts`, job `inactive-call`; owner's ask 2026-11-02: "next day at
  8 pm, and the day after, for 3 days"): anyone with an account, an unfinished journey (`deriveDropoff` not finished/failed/none) and NO action since they stopped
  (anchor = `lastActivityFor`, the same last-action clock as the WhatsApp journey) gets one Ello `leadCallback` call at `calls.inactiveCallAt` (default 1200 = 8:00 PM IST; prod is set to 810 = 1:30 PM, the owner's choice)
  on each of the next `calls.inactiveDays` (3) India days (day 1 = tomorrow), purpose `inactive_followup`, `days_inactive` = that day number (1 = yesterday) +
  stall fields. Switch `calls.inactiveEnabled` (**off**), cap `calls.inactiveDailyLimit` (50); also the master `calls.nudgeEnabled`, the call test list, calling hours
  (8 PM is inside 07:00–21:00; a tick missed past 21:00 skips that day only), quiet gap after a message, do-not-contact. Claim `inactive:<customerId>:<day>`
  (kind `inactive_call`, one per person per day) before dialling; a failed dial is not retried that day. The 30-minute "why did you stop" CALL rules stay off for now.
  Prompt: section E in `prompts/ello-outbound-ruby-prompt.md` (edited locally, under the 5,000-token limit; paste into Ello by hand).
- **Calls on the user profile.** Admin → Users → a user now has a "Voice calls" card (`CallList`, the same rows and detail as the Customer profile's Calls tab:
  context given, outcome + source, summary, transcript, recording), from `GET /api/admin/users/:id` → `calls` (by phone, 50 newest), with a "Full journey" link to
  `/customers/:id`. Before this only the Customer profile showed calls.

---

## Outreach scenarios (Sachin's review, built 2026-11-04; sheet `docs/Outreach_Scenarios_Plan.xlsx`)

- **Scenario 1 (mobile entered, OTP not verified, app + website):** the install reminder's "unverified" run, SMS-only (5 min + 1 day), armed
  from the website AND the app OTP request. Old call rule "CALL — entered phone but never verified OTP" is switched off on prod.
- **Scenario 2 (OTP verified, PAN not done):** a drop-off STAGE TIMELINE (`dropoff.schedule.otp_verified`, Configs → Stage outreach). Timeline
  rows may be **calls** (`channel: 'call'`, placed by `lib/dropoffCall.ts`) and **set times on a later India day** (`atClock: true`,
  afterMinutes = day × 1440 + minute of day; `stepsFromRows(rows, startAt)` turns them into delays). A stage with a SAVED timeline uses it
  alone: no 7 AM daily WhatsApp, and `inactiveCall.ts` leaves it out. Sachin's timeline: WA 30 min, WA 4 h, call D1 11:00, WA D3 19:00,
  call D5 18:00, WA D7 10:00. Prod needs the deploy before such a timeline can be saved (old code rejects calls/set times).
- **Welcome WhatsApp** after a WEBSITE OTP verify (`lib/welcomeMessage.ts`, switch `welcome.sendEnabled`, off): template
  `welcome_continue_app` (approved 2026-11-04 as MARKETING by Meta though submitted as Utility; image header = `https://swiftloan.ai/whatsapp-welcome.png`, which every send must carry; {{1}} name,
  {{2}} link; Meta id 1745051353263012, submitted 2026-11-04). Once per number. Meta rejects a body that ends with a variable.
- **Missed call → "sorry we missed you"** (`lib/missedCallNote.ts`, from the drop-off tick): an unanswered timeline call gets one WhatsApp
  with the SAME welcome template `dropoff.missedNoteMinutes` (5) after it ended. Not counted as a touch.
- **One contact limit** (`lib/contactPolicy.ts`, Admin → Timings → Per-person limits): `limits.touchesPerDay` (2), `limits.touchesPerWeek`
  (6), `limits.noCallAndMessageSameDay` (on). Checked by the drop-off timeline, install reminders, welcome, the daily call and the
  stuck-step call rules; a touch over the limit is SKIPPED (recorded), not delayed. Pass the job's `now` (tests time-travel).
- **SMS in every scenario (owner, 2026-11-04): only two registered texts** (`lib/smsRoute.ts`): `LINK_SMS` (1277179300146510723,
  "…incomplete at {step}… :{link}") everywhere, `PAN_PENDING_SMS` (1277179266527595706, "verify your PAN") only for an APP user stopped
  before PAN. `sendRegisteredSms` honours `installSmsGateway: "otp"`. Welcome SMS right after OTP verify (`sendWelcomeSms`, switch
  `welcome.smsEnabled`): app → PAN text, website → link text. **Every drop-off WhatsApp is followed by its SMS** (`lib/smsFallback.ts`,
  owner: both, with a gap): `dropoff.smsFallbackMinutes` (10) after each WhatsApp, the same step goes once by SMS (`dropoff.smsFallbackEnabled`,
  on); `dropoff.smsOnlyIfUndelivered` (off) narrows it to undelivered WhatsApps only. Not sent if they came back or moved on in between. Welcome SMS and fallback SMS are exempt from the touch count (same touch).
- **Scenario 3/4 timelines** (to save after the deploy): `dropoff.schedule.eligibility_started` = WA 30 m, WA 4 h, call D1 11:00, WA D3 19:00,
  call D5 18:00, WA D7 10:00; `dropoff.schedule.offer_viewed` = call 10 m, WA D1 10:00, call D2 18:00, WA D4 10:00, call D5 14:00, WA D7 10:00.
- **Voice agent briefing tells the truth (2026-11-04, `lib/callSituation.ts`):** for a signed-in customer, `lead_stage` / `lead_journey*` /
  `lead_next_action` and the new `call_situation` come from stored data (`deriveDropoff`), not `Customer.currentStage` (the app's status
  screen fired `application_submitted`, putting people who never applied at "stage 10, KYC completed"; `tracking.routes.ts` now ignores that
  event unless a LenderApplication exists). With offers: `offer_count` + best offer (highest amount; `best_offer_*`). `lead_first_name` /
  `lead_name` fall back to the account name in normal capitals. Ruby's prompt opens from `{{call_situation}}` and, with offers, the best
  offer first (`prompts/ello-outbound-ruby-prompt.md`, local; paste into Ello; keep ≤ ~3,530 words). Ello's own default first message
  ("Hi! How can I assist you today?") must be blank on the Ello dashboard.
- **Scenario 5 (no offers, critical moment):** the `rejected` drop-off run is armed at once (no idle wait, `startAt` = the lookup time) and
  coming back never restarts or ends it; the no-offers call ignores the quiet gap after a message. Ruby (prompt section A) asks what they need
  (amount + purpose, employment, take-home, EMIs, city/PIN, how soon, callback time/language, OK to share with other lenders) and reports it with
  `report_call_outcome`; the webhook keeps the extra answers in `CallAttempt.details.requirement`, shown in Admin → the call → "Captured on the call".
  The Ello `report_call_outcome` tool needs those parameters added on the Ello dashboard. Live once `dropoff.noOffersCallEnabled` is on.
  **Every no-offers person is called, at once (owner, 2026-11-06):** the prequalify route calls `callNoOffersNow` (`appDropoff.ts`) the moment
  the lookup ends with none (fresh or reused result), so Ruby rings without waiting for the minute job or the call delay. No per-pass cap, no
  lifetime cap (`limits.noOffersCallsPerPerson` default 0), and the "once per step per day" and "another sequence owns them" arming rules do not
  apply to no offers. Still: the switches, do-not-contact, the store-reviewer phone, calling hours (out of hours → the tick rings at the next
  opening) and one call per no-offers run (a person whose run is still on is not rung again; a new result after it ended is).
- **WhatsApp image templates (owner, 2026-11-06).** Every send of a template approved with an IMAGE header must carry the image's https URL;
  `sendWhatsAppTemplate` now adds it by itself (`lib/templateImages.ts`): the "Image address" saved on the template in Admin → Configs →
  WhatsApp (Vox) → Templates, else the shipped banner (`website-next/public/whatsapp-*.{png,jpg}`). A new image template = upload the picture
  anywhere public over https and paste the address; no deploy. Drop-off defaults now use the image templates: continue → `continue_application_link`
  ({name},{step},{link}) / `continue_application_app` ({name},{step}) (Meta made both MARKETING), offers → `offers_ready_view_link`
  ({name},{ref},{link}) / `offers_ready_open_app` ({name},{ref}) (UTILITY), no offers → `no_offers_call` ({name}). Utility wording that Meta keeps:
  report the status ("has a pending step: …", "offers … are ready") and end with "Reply to this message if you need help."; "incomplete …
  continue where you left off" / "open the app and apply" become Marketing. Vox's template image upload fails (500) on large PNGs with spaces in
  the name: upload a ~100 KB 1424×752 JPG with a plain name.
- **WhatsApp, SMS and call are independent (owner, 2026-11-06).** The drop-off follow-up SMS (`lib/smsFallback.ts`) now follows each WhatsApp
  STEP in the run's history (`whatsappStepsDueSms`), whether the WhatsApp was sent, failed or skipped for a WhatsApp-only reason; before, a
  WhatsApp that never left meant no SMS. Not for log-only steps or ones held back by the test list / a contact limit. Claim key
  `smsfb:<run id>:<step>` (old per-message keys are still honoured). "No offers" has no registered SMS text yet, so it still gets none.
- **Missed no-offers call → note (owner, 2026-11-06).** `missedCallNote.ts` also follows an unanswered no-offers call (`noOffersCall.ts` now stores
  `callAttemptId` on its claim), with its own Utility template `no_offers_missed_call` ({name}; Voxvalley setting `missedNoteNoOffers` overrides,
  blank = off) instead of the welcome text. **The template must be approved in Vox before this sends.**
- **No offers is its own Stage outreach stage.** A `rejected` drop-off run belongs to stage `eligibility_completed` ("Fetching offers" /
  "No offers found"), so it can have its own timeline (`dropoff.schedule.eligibility_completed`, Stage outreach → that step). Until one is saved it
  keeps the shared schedule + 7 AM daily messages, as before; a saved one replaces both.
- **"I'll send you the link" on a call (`send_app_link` → `POST /api/conversations/send-link`, `lib/agentLink.ts`):** sends the app link by SMS
  (LINK_SMS) AND WhatsApp (the drop-off "continue with link" template, now `continue_application_link`), same three values: name (our records, else "Customer"), status "Starting a Loan
  Application" (Voxvalley `callLinkStep` overrides), link `/dl?ref=<their token>` (made as an ended `JourneyReminder` row if they had none, so no
  reminder job runs it) or `/dl?campaign=voice_agent` for an unknown number. Any valid number; do-not-contact / review phone / test list refused;
  one per phone per hour; kind `agent_link`, exempt from the touch limit. Test: `bash scripts/journey/run-agent-link.sh`. Ello setup:
  `docs/ELLO_TOOL_CONFIG.md` §1d.
- **Contact limits loosened on prod (owner, 2026-11-05):** `limits.noCallAndMessageSameDay` off, `limits.touchesPerDay` / `touchesPerWeek` 0 (no
  limit), `limits.phoneCooldownHours` 0, `limits.dropoffRerunDays` 1 (0 allowed after this change), no-offers call ON (`dropoff.noOffersCallDelayMinutes` 1;
  since 2026-11-06 no lifetime cap, see Scenario 5). New switches `welcome.oncePerNumber` and `install.unverifiedOncePerNumber` (default
  on = old once-ever behaviour; off = welcome at most once per India day, Scenario 1 again on every unentered OTP unless a run is active).
  "Skip a message that is this late" (`dropoff.maxLateHours`, `install.maxLateHours`, `applied.maxLateHours`) set to 168 h on prod (owner: a held message
  must still go); after this change 0 = never skip (`reminderSchedule.ts nextAction`). Calling hours still hold a message until 7 AM.
- **Only the Journey sheet runs (owner, 2026-11-04).** On prod every stuck-step call rule, the daily 1:30 PM call, the no-offers call, the
  website enquiry call and the drop-off WhatsApp switch (`dropoff.sendEnabled`, back on with the timelines at go-live) are OFF. The old
  verified-visitor install reminders have their own switch `install.verifiedEnabled` (env `INSTALL_REMINDER_VERIFIED`, default off); the
  reminder row and its link are still created. Code was switched off, not deleted (the same engines run the scenarios). Upshot's own
  SMS journeys are still on in the Upshot dashboard.

---

## No offers → other lenders, Aurix OTP skip, and apply-flow fixes (2026-11-14)

- **No offers never dead-ends (app + website).** When the eligibility check returns no offers for ANY reason (`not_eligible`, `duplicate`,
  `technical`, a failed request) and Yubi is on (`/config/features` → `altOffers`), the loading screen shows a 3-second pop-up ("We are trying
  very hard to get the best offer for you" / "We are trying with different lenders…", with Continue) and goes straight to the Yubi journey.
  Rule: `shouldContinueToAltOffers` in `src/utils/offersFallback.ts` (app) and `website-next/src/lib/offersFallback.ts` (website), both tested.
  App: `finding.tsx` shows the pop-up, sets `state.offersFallback`, and `fare.tsx` opens on the Explore-lenders tab (the Instant-offers tab keeps
  the reason, Retry and Update details). Website: `/apply/finding` mints the Yubi link and navigates (history is first replaced with
  `/apply/offers`, so Back lands there, not on the loader); it sets `sl_alt_auto` so `/partner/return` goes straight to My Applications with
  NO "Did you proceed?" question (owner's decision; the manual Get more offers button still asks). Yubi off / unreachable = the old empty state.
  The app tracks `alt_offer_auto_continue`; the agent gets `api_context.offersFallback` (never say "rejected").
- **Aurix lender page without a second OTP.** Aurix's page (`pt.aurix-partner.com`) reads an `authtoken` query parameter: the customer's
  X-Aurix-Token (`/api/generate_token`). `POST /applications/:id/offers/:offerId/apply` now returns `redirectionUrl` with it added
  (`server/src/lib/aurixHandoff.ts`: only `https://*.aurix-partner.com`, never stored; `Offer`/`LenderApplication` links stay plain; the
  reviewer sandbox gets none; no token = the plain link, i.e. Aurix's own OTP screen). App (`offers.tsx useOfferSelect`) and website
  (`useApplyToOffer`) open the returned link; the app strips it from the copy of the apply response given to the voice agent. Confirmed on
  Android against Aurix prod (owner). Aurix published no spec for this: the parameter was read from their web bundle.
- **Desired loan amount has no default.** `appAmount` starts at 0 and "loan amount" is the first entry of `missingBasicRequired`; a returning
  applicant's own `draftLoanAmount` still fills it. The home headline falls back to ₹1,50,000 when it is 0. (The website already worked this way.)
- **Compare offers ranks by three things only:** lowest interest rate (default), lowest processing fee, lowest EMI. Rankings that pick the same
  lender are merged into one option (`distinctRankChoices`).
- **Ruby welcome intro (app only).** `WELCOME_CDN_BASE` now points at the public `swiftloan-prod` bucket folder (`ruby-welcome-v1.gif|m4a`; bump
  `WELCOME_ASSET_VERSION` and upload `-v2` files to change the clip). The GIF and the voice-over (both 10.0 s) start in the SAME tick once both
  are loaded; before, the audio autoplayed while the 8 MB GIF was still decoding, so the intro closed mid-clip. The website no longer plays it.
- **Camera permission.** Android: `ensureCameraPermission()` (`src/utils/cameraPermission.ts`) asks right before `launchCamera` (PAN photo and
  profile photo); the image picker opens nothing without the runtime permission, and the one-time permissions screen is often never shown.
  Website step 1 has "Take a photo": a phone opens its camera app (`capture="environment"` input), a computer opens `CameraCapture` (webcam).
- **Website apply steps.** A step's actions (`BottomBar`) are drawn in the PINNED top bar via a portal (`ApplyShell`), never at the bottom under
  the floating Ruby button; the frame is one screen tall and only the content panel (`data-apply-scroll`) scrolls, so use
  `scrollApplyContentTop()` instead of `window.scrollTo`. Steps 1 and 3 use the `roomy` column; step 1 stacks upload / divider / PAN on phones.

---

## Details from the mobile number at login (Digitap "Mobile to Prefill", built 2026-11-18; UAT only so far)

When an OTP is REQUESTED (app `/auth/otp/request`, website `/otp/request`; every account) the server asks Digitap for the person's details by
mobile number, once per number, in the background (`startMobilePrefill`; never slows or fails the request). Since 2026-11-19 (owner) the lookup is
made at the request, not after the OTP, so the details are ready the moment the code is entered. At that point the answer is ONLY saved in
`MobilePrefill`: the number is not proven yet, so the profile is not filled and nothing is told to any client or to the agent. When the OTP is
ACCEPTED, `finishMobilePrefillAtLogin` (awaited in `verifyOtpAndLogin`, at most ~2 s for a lookup still running) copies the details into the empty
`User` columns; with no earlier lookup it starts one then. Provider side: `server/src/lib/digitap.ts` (config,
request, mapping; pure and tested). DB side: `server/src/lib/mobilePrefill.ts`. API doc: v1.4 (`POST <base>/mobile_prefill/request`, Basic auth).
- **Off unless** `DIGITAP_BASE_URL` + `DIGITAP_CLIENT_ID` + `DIGITAP_CLIENT_SECRET` are set AND the switch `prefill.digitapEnabled` is on
  (Admin → Timings → Tracking & limits; env `DIGITAP_ENABLED` is its starting value). Off = the flow is exactly as before.
- **Name sent with the lookup** (`chooseName`): the person's own first + last name when we have them (`name_lookup: 0`); otherwise Digitap's own
  name lookup (`name_lookup: 1`). `DIGITAP_TEST_NAMES` ("First Last,First Last,…", a random one per call) is honoured ONLY when the address is the
  UAT host `svcdemo.digitap.work` — sandbox testing, never production. `DIGITAP_NAME_FALLBACK` = the request's `name_fallback`.
- **Asked for:** `options: [alternate_mobile_numbers, additional_details]`. A 403 "not enabled for this client" is retried once without options.
  `official_documents` and `alternate_emails` are never requested and are stripped from the stored answer.
- **Saved:** table `MobilePrefill` (migration `20261118120000_mobile_prefill`, additive + idempotent; apply with `prisma migrate deploy`), one row
  per user: status `found | not_found | error`, Digitap's request ID, and the details + answer AES-encrypted in `dataEnc` (omitted from queries by
  default). Also copied into the EMPTY columns of `User` (never overwriting): name, `dob`, `gender`, `email` (skipped if another account has it),
  latest address, `alternateMobile` (latest one), `employment` ("SALARIED" → `salaried`), `monthlyIncome` = the HIGHEST number of `income_range`
  (**the doc does not say whether that range is monthly or yearly: confirm with Digitap before production**; the range text itself stays in
  `MobilePrefill`), `creditScore`, and the PAN as `panEnc`. Re-lookup: never after `found`; `not_found` after 7 days; an error after 10 minutes.
- **`User.panOnFile` is NOT set at login** (it means "step 1 done" to the drop-off messages, website reminders and app resume). It is set when the
  user starts an application: `POST /api/kyc/prefill/use` (`usePrefillForApplication(…, {attach:true})`). `GET /api/kyc/prefill` is the read-only peek.
  Both return only `{found, maskedPan, prefill}`: never the PAN, the score or the income.
- **Starting an application with details on file skips step 1 and the Aurix PAN check** (owner's decision): the app's `basicpan.tsx` and the
  website's `apply/step-1` ask `/kyc/prefill/use` on opening; `found` → the loader, then step 2 with a masked PAN and the fields filled (step 2's
  existing "PAN on file" path: `usePanOnFile`). Because no `PanRecord` exists, the offers request carries the ASSUMED `PanVerificationDTO`, and
  step 2 shows no Aadhaar chips. Back from step 2 → step 1 with an EMPTY field (app: a masked PAN in state is cleared; website: a hand-off already
  in the tab); a PAN typed there goes through the normal Aurix check. A user with a DIFFERENT PAN already on file is never switched: normal step 1.
  Nothing found / error / off / offline → normal step 1.
- **What the voice agent is told (owner, 2026-11-19: basic details only, and only after the OTP).** `GET /context/me` carries
  `prefill: {available, panAvailable}` (flags only, `lib/userContext.ts`); when `available`, the app adds `page_context.details_on_record`
  (`basicDetailsForAgent` in `src/state/store.ts`): name, date of birth, gender, city, state, PIN code, employment type and `pan_on_record`.
  NEVER the PAN, the score, the street address, the income, an alternate number/email or the raw answer. Before the OTP the agent gets nothing.
  Prompt: "Details already on record" in `prompts/ello-inapp-copilot-prompt.md` (edited locally; paste into Ello by hand). App only so far: the
  website voice assistant is not given these.
- **Cost of the early lookup:** every number that requests an OTP is a lookup (a paid one when a record is found), including numbers that never
  enter the code; still once per number, and OTP requests are rate-limited.
- **Logs:** on the UAT host every call prints the complete request and answer to the server log (`[digitap-req]` / `[digitap-res]`), always, with no
  switch (owner, 2026-11-18); the client secret is never printed. On any other host only the outcome is logged and the `/logs` page gets the envelope.
- **Open before production:** monthly-vs-yearly income; consent wording for fetching details by number (step 1's consent tick is skipped for these
  users); the master OTP and reviewer login sign in without proving the number, so with this on they would fetch that number's real details;
  step 2's card still says "PAN verified" although nobody verified it; admin has no view of the fetched details or score yet.
- **Tests:** `server/src/lib/{digitap,mobilePrefill}.test.ts`, `cd server && bash scripts/journey/run-mobile-prefill.sh` (36 checks: throwaway DB
  built by `migrate deploy`, fake Digitap on localhost), app `__tests__/applicationFunnel.test.tsx` (skip + back).

---

## Customer status in admin = stored data, not the journey stage (2026-11-19)

Customers showed "Application submitted" for almost everyone: 696 of 949 on prod, while about 105 had applied with a lender and 539 had
been told "no offers". Cause: the lender (Aurix/KFT) webhook recorded EVERY status push (PAN check, bureau pull, eligibility) as the journey
event `application_submitted`, which moved `Customer.currentStage` forward for good.
- **Webhook (`lib/lenderJourneyEvent.ts`, pure, tested):** `application_submitted` is recorded only when the customer really applied (the
  lender's state is `application_submitted` / `kyc_completed` / `post_lender_redirection_journey`, or the application already has a
  `LenderApplication` / applied offer). Every other push is the neutral `lender_update` (no stage; in `SYSTEM_EVENT_NAMES`). A technical
  failure is never a submission.
- **Real status (`lib/customerStatus.ts` pure + tested, `lib/customerStatusDb.ts`):** decided from stored data, the same way as
  `dropoffSteps.ts` / `callSituation.ts`. Order: do-not-contact (`lost`) → the furthest lender application → the MOST RECENT application
  (offers ready / no offers + reason / failed / checking / filling details) → the account (PAN on file, number verified, OTP not entered) →
  no account (lead stages, or "Account deleted" when the linked account is gone). Statuses and labels: `CUSTOMER_STATUSES`
  ("No offers found" is new; the stage list never had it). The account is matched by PHONE first, then `userId` (same as the customer page).
- **Where it shows:** `GET /api/admin/customers` returns `status: { key, label, tone, detail }` per row and takes `?status=<key>`;
  `GET /api/admin/customers/statuses` (same filters) gives the list with counts for the filter; `GET /api/admin/customers/:id` returns
  `status`; the CSV export takes `status` and has `status` + `statusDetail` columns. The status is not a column, so the filter reads the slim
  list and decides in memory (three grouped reads, arrays as one parameter each: 949 customers in ~170 ms). `?stage=` still works for old links.
- **Still stage-based:** `Customer.currentStage` and everything that reads it (milestone tracker, stuck-step rules, Notify segments, the
  active-users and app-downloads lists). It is correct again after the one-time script, but has no "no offers" value ("Eligibility checked").
- **One-time correction: `server/scripts/fix-customer-stages.sql`** (psql; dry run by default, `-v apply=1` to apply; safe to repeat). Renames
  the wrong timeline events (`lender_update`, `status_viewed`; nothing deleted) and moves the wrongly advanced customers back to the furthest
  stage their own timeline supports, never below "OTP verified". It does not touch `lastNudgedAt` / `lastActivityAt`, so it triggers no
  message or call. **Run it on prod AFTER this code is deployed.** On the 2026-11-19 copy: 2,263 + 6 events renamed, 601 customers moved
  (588 → Eligibility checked, 13 → Offer selected), 95 left at "Application submitted".
- Not changed: the app still names its status-screen event `application_submitted` (the server ignores it unless a lender application exists).
- Tests: `lib/customerStatus.test.ts`, `lib/lenderJourneyEvent.test.ts`, `admin/src/lib/customerFilters.test.ts`.

---

## Admin Alerts: everything sent to customers in one list (2026-11-19)

Sidebar **Alerts** (`admin/src/app/(dash)/alerts`) replaces the separate **Messages** and **Calls** pages (`/messages` and `/calls` now
redirect to it). One row = one thing we sent: exact time, type (WhatsApp / SMS / Push / Call), a plain name, how it ended, and the
error when it failed. Clicking a row opens the rest (message text and delivery times, or the call's summary, recording and transcript).
- **Rules: `server/src/lib/alerts.ts`** (pure, tested). `alertName` turns a template / DLT id / call reason into words ("Continue
  application", "No offers call"); `alertError` makes a provider's answer one short line; five outcomes for every type: `success`
  (delivered / read / call answered), `sent` (provider accepted it, delivery NOT confirmed: SMS has no delivery report and WhatsApp none so
  far, so most messages stay here), `not_answered`, `failed`, `pending`.
- **Query: `server/src/lib/alertsDb.ts`.** ONE `UNION ALL` over `MessageDelivery` (not `unparsed`), `CallAttempt` (`phone_outbound` only)
  and `OutboundRequest` push events, so paging, filters and counts agree. A call the provider never reported on (our clean-up job closes it
  as failed with "no terminal webhook…") is **Not answered**, not Failed. Push rows still waiting in the queue, or refused because the push
  integration is switched off, are NOT listed (nothing left the server); the summary returns `pushEnabled` and the Push tile says "Switched off".
- **API (`modules/adminAlerts.routes.ts`, `/api/admin/alerts`):** `GET /` (`type`, `status`, `from`, `to`, `search` = mobile number or name,
  `customerId`), `GET /summary` (counts per type and outcome for the same slice), `GET /:type/:id` (one alert in full; a call's JSON
  summary is reduced to its text by `callSummaryText`). `/api/admin/messages` and `/api/admin/calls` are unchanged and still used by Configs.
- **Customer page:** new **Alerts** tab (`components/alerts/CustomerAlerts.tsx`): type chips with counts, the four send buttons
  (`SendActions variant="bar"`: buttons only) and the same table. Removed from that page: the "Recent messages" list and the reach-out
  block under Milestones, the "Nudges delivered" tile (now "Alerts sent") and the "Send nudge" card (the tab is now "Attribution").
  The Calls and Conversations tabs stay.
- **Gone with the old pages:** the call-system health section (overdue-job notice and schedule guide) and the three 24-hour message tiles.
  Their components (`components/calls/*`, `components/whatsapp/SentMessages.tsx`, `lib/calls.ts`) are still in the repo, unused by any page.
- Tests: `server/src/lib/alerts.test.ts`, `admin/src/lib/alerts.test.ts`.

---

## Removed features (2026-11-23, owner's request after the admin audit)

Four things nobody used on production (0 referrals, 0 campaigns, 0 pre-approved plans) were removed from the code AND the
database. Migration `20261123120000_drop_unused_features` drops the tables: **destructive, apply with `prisma migrate deploy`
in the same deploy as the code**. Do not re-add any of these without the owner asking.
- **Friend referrals:** tables `ReferralCode`, `FriendReferral`; `/api/referrals/*`, `/api/admin/referrals`; the app's `referral`
  screen, Profile link, pending-code storage and `ref*` strings; admin `/referrals`; timing `referral.eligibleDays`.
  **Kept:** install links (`/dl`, `AppClick`, `AppDownload`, `/api/attribution/*`, `lib/referral.ts` now holds only click + claim).
  `newReferralCode()` is still the generator for a visitor's link reference ID.
- **Outbound campaigns:** tables `Campaign`, `CampaignContact`, column `CallAttempt.campaignId`, four enums; `campaigns.routes.ts`,
  `campaignRunner.ts`, `campaignSchedule.ts` (its `localParts` lives on in `lib/localTime.ts`), segments, Ello's batch-campaign
  helpers, the `campaign` voice-agent role, "Start campaign" on the Loans/Revasure/Yubi lists (Export CSV stays), admin `/campaigns`.
  **Kept:** the plain `campaignId` attribution text on `Customer` / `Lead` / `AppClick` / `AppDownload` (a link's campaign slug).
- **Pre-approved plans:** table `PreApprovedPlan` (model `MarketLoanOffer`), `/api/market-loan-offers` + `/api/preapproved-plans`,
  the app's hidden "Available offers" component, admin `/preapproved`. **Kept:** Pre-Qualifying Offers (`PrequalifyingOffer`).
- **Notification Rules page** (`/notifications-rules`) and the list/create/seed/run/queue endpoints only it used. **Kept:** the
  `StallRule` table and `PATCH|DELETE /api/admin/stall-rules/:id`, because Configs -> Stage outreach edits the same rules.
- **Old admin pages** that only redirected (`/leads`, `/onboarding`, `/calls`, `/messages`) and their unused components
  (`components/calls/*`, `whatsapp/SentMessages.tsx`, `lib/calls.ts`). `/leads/[id]` stays (the voice widget opens it).
- App versions already installed still show "Refer a friend" in Profile; that screen will say it could not load.

## Admin tidy-up after the audit (2026-11-23)

- **Conversions & Commercials** is shown only on Overview and its own tab (removed from Customers, Loan Pipeline, Revasure, Yubi).
  Each percentage is **customers in that state / total customers**, each customer counted once in the furthest state any of their
  applications reached (`lib/conversions.ts customersByBucket`), so it cannot pass 100% (it used to divide applications by customers:
  "Rejected 126%"). `count` = customers, `applications` = applications, worth = sum over applications. The drill-down list still lists applications.
- Overview no longer has the Active Loans / Total Disbursed / App → Disbursal tiles (lenders report no disbursals; always zero).
  Loan Pipeline (renamed "Applications" on 2026-11-23; still `/loans`) has no Approved / Disbursed / Closed chips. Yubi shows one summary line instead of five tiles.
- **Admin notifications:** the automatic `app_nudge` ("user needs help") alert is no longer created (`lib/appNudge.ts` keeps the customer
  follow-up). `notifyOnce` (`jobs/tracking.jobs.ts`) raises ONE alert per loan / onboarding ever, read or unread: checking only unread rows
  re-created every alert right after it was marked read. Migration `20261123130000_notifications_backlog_read` deletes the old
  `app_nudge` rows and marks the rest read (data only; deploy with the code).
- **Featured offers stay ON (decision reversed 2026-11-26).** The 23 Nov plan switched off the `PrequalifyingOffer` rows (sample data
  from `prisma/seed.prequalifying.ts`; never run that seed on prod: it deletes and re-creates them). Its migration
  `20261123140000_prequalifying_offers_off` ALREADY RAN on dev and prod on 2026-11-26 (prod 05:12 UTC), so the file stays in the repo
  (it never runs twice; it does not match freshly seeded rows) and the offers are switched back on as data, in Admin → Pre-Qualifying
  Offers. `FEATURED_OFFERS_CACHE_KEY` is `v2` (as on main). The app saves the list once and never refreshes it: bump the key only when every
  phone must reload.
- **API & Webhook Errors** hides our own inbound 401 / 429 rows unless `includeNoise=1` (`lib/apiErrors.ts`); a lender's 401 / 429 always shows.
- **Dashboard** (was "Master Overview", still at `/overview`). Its graphs are `admin/src/components/DashboardGraphs.tsx` (plain CSS/SVG)
  fed by `GET /api/admin/dashboard/graphs?from=&to=&days=` (rules in `server/src/lib/dashboardGraphs.ts`, tested): how far people get
  (five steps, people counted once), what happened to people who checked eligibility (latest application), loan amount asked for, and
  three daily graphs by India day. Six header cards sit on top (users, applications, amount requested, amount disbursed, got offers %, rejected): the last two count PEOPLE once (`stats.peopleChecked/peopleWithOffers/peopleRejected` on `/dashboard/overview`). They replaced the 8-stage funnel, the two pipeline bars, "Applications vs disbursals", Leads by source
  and Applications by product. The rest of the first design (today tiles, needs-attention list,
  lender table) was dropped and the file deleted: the owner gives the Dashboard items one by one.
- **Dashboard is being rebuilt item by item (owner, 2026-11-23).** The page now holds ONLY the six header cards. The owner names the
  next block each time; do not add anything unasked. `components/DashboardGraphs.tsx` (+ `/dashboard/graphs`) and `ConversionsPanel`
  are no longer on the Dashboard (the panel is still the Conversions & Commercials tab); the graphs component is kept, unused, for reuse.
- **Admin shell (2026-11-23):** there is no top bar any more (page title, "N active today" and the avatar are gone; each page has its
  own heading). The signed-in admin is a profile block pinned to the bottom of the sidebar (name, email, link to `/account`, Sign out
  button). `Shell.tsx` reads the admin from localStorage AFTER mount, which also ended the old dev-mode hydration warning.
- **Dashboard block 2: "Daily activity" (titled "People per day" until 2026-12-02)** (`admin/src/components/PeopleDailyChart.tsx`, recharts): ONE line graph, each line with its colour filled underneath (area chart), strong colours (deep teal, blue, green, slate; the first pale set was rejected). It OPENS with Users (renamed from "Registered" on 2026-12-02; data key still `registered`) and Got offers only; Applied and Rejected are hidden until their box is clicked (owner's final choice on 2026-11-23 after trying bars, stacked bars and lines+bars; no Show switch any more) (registered,
  applied, got offers, rejected), range chips Last 7 days / 1 month / 3 months / Custom dates, hover card, click a name to hide its line.
  Data: `GET /api/admin/dashboard/people-daily?days=` or `?from=&to=` (India days, each person once per day; `dailyWindow` /
  `peopleTotals` in `lib/dashboardGraphs.ts`). "Applied" here means sent an application for offers, not applied to a lender.
- **Dashboard block 3: "Lenders"** (`admin/src/components/LenderBars.tsx`, recharts): ONE stacked horizontal bar chart. Y axis = seven
  statuses that mean the same for all three lenders (`LENDER_STATUSES` / `lenderStatusOf` / `lenderStatusRows` in
  `lib/dashboardGraphs.ts`): Sent, Applied / in progress, Offers ready, Approved, Disbursed, No offers / rejected, Failed. Each bar is
  split into the lenders' counts (Aurix, Yubi, Revasure) along the X axis; the legend is the lenders (click to hide one) and the hover
  card lists each lender's own status words. "Sent" is everything handed over; something still waiting for the lender's first word
  (Yubi "sent, no update yet", Aurix "checking now") is counted in Sent only. Rows are ordered biggest first, smallest at the bottom (owner). Approved / Disbursed are 0 until lenders report them.
  Aurix = applications sent for offers (`LoanApplication.status`, drafts and PAN-pending left out); Yubi = referrals by
  `PartnerReferral.lastStatus`; Revasure = its answer to our leads. Data: `GET /api/admin/dashboard/partners` (`statusRows`, all time).
  (The owner went pies -> separate bars -> one bar per lender -> this, all on 2026-11-23.)
- **Dashboard block 4: "Overall outcome" pie** (`admin/src/components/OutcomePie.tsx`), on the RIGHT of the lender chart (`.dash-lenders`
  grid; under it below 1100 px): got offers / no offers / rejected over the three lenders together, with each lender's part under every
  slice. Rules: `overallOutcomes` / `overallOutcomeOf` in `lib/dashboardGraphs.ts` (same endpoint, `overall`). Got offers = a lender made
  an offer (applied since or not); No offers = it looked and offered nothing (Aurix `rejected`, Yubi `NO_OFFERS`); Rejected = it turned the
  person down (Yubi lead / application rejected, Revasure not eligible / already registered). Waiting, accepted-only leads and technical
  failures are in none of the three, so the pie's total is smaller than "Sent".
- **Dashboard block 5: two tables** (sits RIGHT UNDER the People per day graph, above the Lenders row; `admin/src/components/DashboardTables.tsx`, `.dash-tables` grid, left wide / right narrow; stacked
  below 1100 px). LEFT "Active today": customers who acted since 00:00 India time, newest first (25 shown, link to all): name (from the
  account when the customer row has none), what they did (their latest app / website journey step today, via `eventLabel`; none = "Opened
  the app"), when (India time), and their real status. Data: `GET /api/admin/dashboard/active-today?limit=`. RIGHT "Where users are now":
  each customer status with its share of all customers and a small bar, from the existing `GET /api/admin/customers/statuses`
  (statuses with 0 are left out; a row links to the Customers list filtered to that status).
- **Customers page top (2026-11-23):** the page heading, its paragraph, the "Unverified numbers" toggle and the old four-number strip are gone
  (`?otp=unverified` in the address still works). Six cards instead, in the same strict 6 / 3+3 / 2+2+2 grid as the Dashboard
  (`.dash-cards`): Total customers, Applied for offers %, Got offers %, Did not get offers %, Applied to a lender %, Rejected customers
  (no offers + rejected by a lender). Worked out from `GET /api/admin/customers/statuses` by `admin/src/lib/customerCards.ts` (pure, tested);
  every % is out of all customers in the current slice and follows every filter except the status one. Export CSV moved into the table toolbar.
- **Applications = Aurix + Yubi + Revasure on one page (2026-11-23).** `/loans` (`app/(dash)/loans/page.tsx`): three summary cards on top
  (NOT clickable), then a segmented switch Aurix / Yubi / Revasure (kept in the address as `?tab=`), then that lender's list
  (`components/applications/LenderList.tsx` shared layout + `lenders.tsx` per-lender rows; `applications.css`). Same five columns for all:
  Customer (name + SL reference + mobile), Amount, Status, Lender (Revasure: loan status from the uploaded sheet), Date. Status chips carry
  counts from `GET /api/admin/applications/summary` (follows search + dates, never the chip). Aurix "All" = every status (`allStatuses=1`,
  now also accepted by the CSV export); chip "Filling details" = draft + PAN pending + prequalifying (`FILLING_STATUSES`). Revasure keeps
  "Upload status sheet" (opens `RevasureMisUpload`) and a click-to-open technical detail per row. `/yubi` and `/revasure` now redirect to
  their tab; both left the sidebar. Yubi rows carry their application (`appRefsById`).
  **Yubi counts only customers who went to Yubi** (`appliedAt` set: 18 on the 23 Nov copy). The other ~2,520 `PartnerReferral` rows are
  background pre-checks created on every eligibility check (see `buildYubiWhere`). The Dashboard "Lenders" chart and "Overall
  outcome" pie use the same rule since 2026-11-23 (`/dashboard/partners` reads Yubi through `buildYubiWhere({})`); before that they
  counted all 2,538 rows as "Sent".

---

## WhatsApp pacing and Vox delivery reports (2026-11-23)

**Why WhatsApp fails (Vox portal → Logs → WhatsApp, 23 Nov 2026):** almost every send fails with Meta error **131042 "Business eligibility
payment issue"** (no valid payment method / balance on the WhatsApp Business account), cost 0. Fix it in Meta's billing, not in code.
Vox's report to us carries only `status`, not the error code, so the admin shows "Failed" with no reason (ask Vox to add
`errorCode`/`errorMessage` to the callback: `messageStatus.ts failureFrom` already reads them).
- **Webhook is configured** in Vox (WhatsApp → Overview → Webhook) for sender `919000209457` → `https://api.swiftloan.ai/api/webhooks/whatsapp?key=…`,
  and reports do arrive. Their shape: `{ from: <our sender>, to: <customer>, status: SENT|DELIVER|READ|FAILED, timestamp, msgId: "wamid.…" }`,
  and **Vox sends every report twice**.
- **Reports never matched before this fix:** we store Vox's send id (`WCA…`), the report carries WhatsApp's `wamid`, and `msgId` was not read,
  so all of them were stored as `unparsed`. Now `messageStatus.ts` reads `msgId` and `DELIVER`, and `messageDelivery.ts linkByPhone` links the
  first report to the newest WhatsApp sent to that number in the last 30 min (`LINK_BY_PHONE_MS`) and keeps the wamid in `gtrid` (indexed:
  migration `20261123150000_message_delivery_gtrid_index`, additive) so later reports match directly. A repeated copy is ignored (`isRepeatEvent`).
  Reports stored as `unparsed` before this are not reprocessed.
- **Reports were refused:** the WhatsApp webhook shared the 240/min webhook limit and the 600/min per-IP catch-all, so the 7 AM batch had 802
  reports refused on 23 Nov. It now has its own limit (12,000/min, key-checked) and is skipped by the catch-all (`app.ts`).
- **Pacing (`lib/sendRate.ts`, pure, tested):** Vox allows **2,500 WhatsApp sends a minute**. Every WhatsApp send goes through one gate
  (`whatsapp.ts sendGate`): at most `limits.whatsappPerMinute` (Admin → Timings → Per-person limits, default 1,000) in any minute; over it a
  send waits, never dropped. The drop-off job works due runs `limits.whatsappParallel` (10) at a time (`runPool`), so a 7 AM batch takes about a
  minute instead of going one by one, and a tick never starts while the previous one is still running. A send Vox/Meta refuses as too fast (429,
  130429, 80007) is handed back and retried a minute later (`retryIfThrottled`), never recorded as failed. The gate is per process (one API node).
- The 7:15 "second wave" seen every morning is runs whose check fell just before 7:00 (outside calling hours) and were re-checked after
  `install.recheckMinutes` (15); expected.
- Tests: `lib/sendRate.test.ts`, `lib/messageStatus.test.ts` (Vox shape), and `cd server && bash scripts/journey/run-whatsapp-pacing.sh`
  (15 checks: throwaway DB, fake Vox, the real webhook route over HTTP with a 1,200-report burst).
  Known and pre-existing: `run-dropoff.sh` has 2 + 10 + 1 failing checks that pin the old schedule/arming rules (same on the committed code).

## API log: failed calls only, kept 30 days (owner, 2026-11-23)

`ApiLog` (Admin → API & Webhook Errors, internal `/logs`) now saves ONLY failed calls (`lib/apiLog.ts isFailedCall`: HTTP 400+, no answer /
status 0, or an `error`; same rule as `apiErrors.ts IS_ERROR`), inbound and outbound. Successes were ~95% of the rows and are no longer saved.
Failures are kept for `tracking.apiLogKeepDays` (Admin → Timings, default 30; was a fixed 24 h). The hourly clean-up also deletes any
successful row, so the first run after the deploy clears the old successes. Consequence: a successful webhook or partner call leaves no trace
here any more (e.g. Vox delivery reports that were accepted); look at the table the call writes to instead.

## Installs from ads are now recorded (2026-11-23)

`POST /api/attribution/claim` refused every install from a Meta ad: Play hands those installs a ~1,100-character referrer
(`utm_source=apps.instagram.com|apps.facebook.com|apps.whatsapp.com&utm_campaign=fb4a&utm_content={…}`) and the route allowed 512, so
142 of 144 installs on 23 Nov 2026 were never recorded (App Downloads showed only organic). The referrer is now cut at 4,000 characters
(`attribution.ts MAX_PLAY_REFERRER`), never refused. An install no SwiftLoan link claims but whose referrer names an ad is recorded as
`source: 'campaign'` with `campaignId` = `meta_instagram | meta_facebook | meta_whatsapp | meta_messenger | google_ads` (or the raw
utm_source for another network) by `adCampaignFromReferrer`; App Downloads shows it as "Instagram ads" etc. (`installContextRead.ts
AD_CAMPAIGN_LABELS`). The app retries a refused claim on each launch until sign-in, so people who had not signed in yet are recorded after
the deploy; the rest are lost.

**Missing installs added back as estimates (owner, 2026-11-30).** The refusals ran from 18 Nov (ads start) to 26 Nov 10:44 AM India time
(fix live). In that window prod had 383 Android downloads against 1,661 first Android sign-ins; when counting works about 83 of 100
installers sign in (900 / 1,088 over 9-17 Nov and 27-30 Nov). 1,619 `AppDownload` rows were inserted by hand (per India day:
sign-ins / 0.83 minus the rows already there; 260, 268, 239, 246, 161, 112, 36, 230, 67), all `platform: android`, `source: campaign`,
`campaignId: meta_ads_estimated` (shown as "Meta ads (estimated)"), no user, no link. Total went 2,110 → 3,729. They are estimates, not
install reports: never match them to a person. To undo: `DELETE FROM "AppDownload" WHERE "campaignId" = 'meta_ads_estimated'`.
**Removed again on 2026-12-11 (owner: "only real installs"):** all 1,619 rows were deleted from prod (total 6,341 → 4,722). Backup of the
rows: `~/SwiftLoan-backups/2026-12-11-estimated-installs/AppDownload_meta_ads_estimated.csv` on the owner's Mac. Checked against Play Console the
same day: device acquisitions Oct 183 / Nov 3,435 / Dec 1-10 2,037 (5,655) vs our real Android 235 / 1,963 / 2,312, so 18-26 Nov is now simply
missing (~1,470 installs) and Meta's count is higher than ours for any period that covers it.
**App Downloads page rebuilt (2026-11-30).** `admin/src/app/(dash)/downloads/page.tsx` is now an analysis page with ONE set of filters
for everything on it: period (Today / Yesterday / Last 7 days / Last 30 days / All time / Custom dates, all **India days**), phone
(All / Android / iPhone) and source. It shows four numbers (Installs with "compared with the stretch before", From ads, Direct installs (source key `organic`: no ad and no link was named),
Signed in Users), a graph of installs per day split by source (per hour for one day, per week past 92 days) with signed in
users as a dashed line, a clickable source list, and two lists: **All installs** (time, phone, source, how we know; paged in the
database, no 2,000 limit) and **Installs from our links** (the old table with follow-up buttons, only installs that carry our link or an
account). Removed as meaningless (only 2 of 3,807 installs are tied to an account): the "With / Without customer details", "Reached
the next step", "Not linked" tiles and the whole "Download journey" card.
- **Rules: `server/src/lib/installAnalytics.ts`** (pure, tested): `installSourceOf` (our link > ad named by Play > organic; sources
  `instagram | facebook | whatsapp | google | other_ads | estimated | organic | links`), `sourceWhere` (the same rule as a database
  filter; a test runs both over the same rows), `installWindow` (India days; "before" = the same length cut at the same time of day),
  `buildInstallOverview`. Reads: `installAnalyticsDb.ts`. Endpoints: `GET /api/admin/installs/overview` and `/list`
  (`period`, `from`, `to`, `platform`, `source`); `GET /api/admin/installs` takes the same `period` and `linked=1` for the people list.
- Everything is COUNTED in the database, so no period is cut short. A sign-in cannot be tied to an install: "Signed in Users"
  (people whose first signed-in app session falls in the period) is shown beside installs, never per source.
- Admin wording and graph helpers: `admin/src/lib/downloads.ts` (tested); graph `components/installs/DownloadsChart.tsx`; styles
  `downloads.css`. `lib/installs.ts` now holds only the people table's wording.
**Installs by Meta campaign (2026-12-01; needs the migration and Meta's key).** An install an ad is named on now keeps Google Play's
text in `AppDownload.playReferrer` (NOT `referrer`, which is one of OUR link references and marks an install as "Our links"), and the
ad it names in `adCampaignId/Name`, `adSetId/Name`, `adId/Name`, `adAccountId`, `adDecodedAt` (migration
`20261130120000_app_download_ad_details`, additive and idempotent; **deploy it with the code**: the install claim writes these columns,
so code without the migration would fail every claim). The text is Meta's AES-256-GCM encrypted ad details
(`lib/metaInstallReferrer.ts`, pure, tested; Meta's `campaign_group_*` = Campaign, `campaign_*` = Ad set, `adgroup_*` = Ad). It opens
only with **`META_INSTALL_REFERRER_KEY`** (env-only, 64 hex characters: Meta App Dashboard → App settings → Basic → Android → Install
Referrer Decryption Key). No key = the text is stored and waits; the hourly job `ad-install-decode` (`lib/adInstallDecode.ts`, or
`npm run ads:decode`) fills waiting installs once the key is set, and a wrong key writes nothing. The page shows **Meta ad installs by
campaign** (Campaign / Ad set / Ad) from `overview.ads` (`buildAdBreakdown`), with a line for installs that are waiting for the key
or were recorded before the text was kept (every install before this ships, and the estimated rows). The mapping of Meta's field
names to Ads Manager levels has NOT been checked against a real referrer yet (no key so far): confirm that the Campaign column shows
`SL_PAN_IN_CPI_051126_C2` / `SL_IN_HSM_CPI_041126_C1` once the key is in. The 310 refused referrers still in `ApiLog` (25-26 Nov) can
be opened with the same key for a look at those two days.
**Checked against Meta (2026-11-30):** Meta's SDK install events (Events Manager) and our Android rows agree per 6-hour block (795 against
845 after the fix), and Meta's SDK saw about 1,610 more installs than we recorded in the bug window (the 1,619 estimates). Ads Manager
credits fewer installs to its campaigns than Google Play's referrer labels as Meta (429 against 518 on 27-29 Nov; the click window is not
the reason: 1,792 at 1 day, 1,814 at 7 days). Why is not known: the raw Play referrer is not stored on a successful claim.

## Application references never fail on a clash (2026-11-23)

`SL-123456` references are six random digits (`utils/ref.ts makeRef`), so as rows grow a new one can hit a number already used; on 22 Nov
2026 two application creates answered 500 ("Unique constraint failed on ref"). Every create that draws a reference now goes through
`withFreshRef`, which draws a new number and tries again (up to 5 times; only a clash on `ref` is retried). Covers `LoanApplication`, `Loan`
and the repayment schedule (`makeRefs` gives each row a different `PAY-` number). The format is unchanged.

## Conversions & Commercials page removed (owner, 2026-11-23)

The admin page `/analytics` ("Conversions & Commercials"), its panel `components/ConversionsPanel.tsx` (+ `.cv-*` styles), the endpoints
`GET /api/admin/analytics/conversions[/list]` and `server/src/lib/conversions.ts` are gone: everything it showed is on the Dashboard (header
cards, "Where users are now") and the Customers cards, and its "Approved" tile was always 0. Earlier notes in this file that mention the
Conversions panel or tab describe the removed page. The voice widget's "show analytics" still lands on the Dashboard.

---

## One counting rule for every admin page (owner, 2026-11-27)

The Dashboard said 1,624 "rejected", Customers 1,548 and the lender chart 3,116 for the same word, and "applied to a lender" was
272 people against 99 that KFT had confirmed. Every count of people now comes from ONE place: `server/src/lib/peopleMetrics.ts`
(pure, tested), fed by the customer's real status (`customerStatus.ts`). **No page keeps its own rule; do not add one.**
- **People, once each.** A count of applications appears only where the label says "applications" (the Applications page).
- **Words:** *Checked eligibility* = asked for offers (never "applied"). *Got offers*. *No offers* = the check found none (never
  "rejected"). *Tapped Apply* = opened a lender's page, not confirmed (status `applied`, now labelled "Tapped Apply, not confirmed",
  and `lender_failed`). *Applied with a lender* = the lender confirmed it (`under_review`, `approved`, `lender_rejected`, `disbursed`).
  *Rejected* = a lender turned down an application the customer made (`lender_rejected`), nothing else. *Lead accepted* = Revasure /
  Yubi took the lead; never "applied".
- **Percentages** are out of the people who checked eligibility; only "Checked eligibility %" is out of everyone in the slice.
- **Who reads it:** `GET /api/admin/dashboard/overview` → `stats.people` (Dashboard cards; `requestedAmountPeople` = each person's
  latest request), `GET /api/admin/customers/metrics` (Customers cards, follows the page's filters), `GET /api/admin/dashboard/partners`
  (lender chart and pie: the Aurix column is `aurixPeopleSlices`, people by status; rows are now Sent, Lead accepted, Offers ready,
  Tapped Apply, Applied / in progress, Approved, Disbursed, No offers, Rejected, Failed; Revasure not-eligible and Yubi lead-rejected
  are "No offers"), and the daily Slack message ("People who got offers", approvals). All use the default Customers slice (numbers
  that asked for an OTP and never entered it are left out), so the totals are equal.
- **Applications page:** an application a lender rejected is stored as `rejected`, the same as "no offers". They are split by
  `LENDER_REJECTED_OFFER` (`listFilters.ts`: an applied offer with `lenderStatus = rejected`): chip "No offers" excludes them, chip
  "Rejected by lender" (`status=lender_rejected`) lists them. Aurix chips: `handoff` = "Tapped Apply", `under_review` = "Applied, in review".
- **People per day** keeps its data keys (`applied`, `rejected`) but the lines are labelled "Checked eligibility" and "No offers".
- Lender decisions reach us only from KFT's status sheet for now (their webhook and `fetch_leads` carry none): 9 were written to prod
  by hand on 2026-11-27 from the 23 Nov sheet. "Rejected" stays small until KFT sends decisions.
- Tests: `server/src/lib/peopleMetrics.test.ts`, `dashboardGraphs.test.ts`, `listFilters.test.ts`, and
  `admin/src/lib/oneCountingRule.test.ts` (fails if an admin file groups customer statuses into its own count again, or adds no offers
  to rejected). `admin/src/lib/customerCards.ts` was removed.
- **Whole-admin count audit (2026-11-27), also fixed:** the Dashboard's first card is "Total customers" = `stats.people.total` (the
  Customers page total; `User` rows also hold numbers that never entered their OTP). People per day: the boxes above the graph count
  each person ONCE over the range (`peopleRangeTotals`; the days added up counted a person once per day). `GET /api/admin/messages/summary`
  and `?stuck=1` leave out `unparsed` rows (provider callbacks we could not match, not sends: 22,491 of 34,907 "stuck"), so the number
  equals the Alerts page's WhatsApp "Sent". App Downloads: "Not signed in yet" is now "Not linked to an account" (an install is tied
  to a person only when it came from our link: 2 of 1,173 on prod), and its funnel says "No offers" and "Tapped Apply or applied".
  Checked and correct: Applications chips vs lists, Yubi, Revasure, Support, Alerts totals, API errors, Users, Leads.

---

## Loan amount step: typed, not the slider minimum (2026-11-27)

46% of applications were exactly ₹25,000 (and half the Revasure leads): the amount starts empty and is required, the app had ONLY the
slider, and its smallest touch chose the 25,000 minimum. The app's Basic details screen (`src/screens/basic.tsx`) now has a box to TYPE
the amount (like the website's step 2), quick picks (₹50,000 / 1,00,000 / 2,00,000 / 5,00,000: never the minimum) and the slider under them.
- Rules in `src/utils/inputLimits.ts` (pure, tested): `LOAN_AMOUNT_STEP` 5,000 (was 25,000 in app and website), `parseAmountInput`,
  `sliderAmountChoice` (while NO amount is chosen the slider cannot choose the minimum; typing 25,000 is allowed), `LOAN_AMOUNT_QUICK_PICKS`.
- `Slider` has `ignoreTap`: a touch alone sets nothing, only a sideways drag does (on while the amount is empty).
- A typed amount outside ₹25,000–₹15,00,000 shows the range in red and Continue stays blocked (`missingBasicRequired`, unchanged).
- Voice: the slider is still the `@role:amount` target (`set_loan_amount`). The typed box's accessibility label is the placeholder, NOT
  "Desired loan amount", so the agent's label lookup keeps landing on the slider. Tool text and the in-app prompt now say: ask how much,
  never pick the minimum (prompt edited locally; paste into Ello by hand).
- Tracking: `loan_amount_chosen` (`source`: typed | quick_pick | slider | agent | prefilled, `amount`) when the application is created,
  to see whether the share at 25,000 falls. Min, max, "no default amount" and the backend are unchanged. Needs a new app release.

---

## Yubi outcomes count everywhere (2026-11-27)

Yubi (YMPL) DOES report the lender's decision by webhook (KFT/Aurix does not). On 26 Nov 2026 referral SL-502614 went NEW_APPLICATION →
READY_FOR_UNDERWRITING → APPLICATION_SANCTIONED → SANCTION_GENERATED → SIGNING_INITIATED → AGREEMENT_SIGNED → READY_FOR_DISBURSEMENT →
DISBURSED in one evening (Aurix had said "not eligible"; the customer came through the no-offers fallback), and the admin still showed
"No offers found" and ₹0 disbursed, because only the status WORD was kept and nothing read it.
- **Rules: `server/src/lib/yubiStatus.ts`** (pure, tested): plain words for every code, `yubiOutcome` (disbursed / approved / in_progress /
  rejected / offer / no_offers / lead), `yubiStatusAdvances` (forward only: a late webhook or poll for an older step never undoes a later
  one, and disbursed stays disbursed), the history helpers, and `yubiAsLenderFact`.
- **Stored:** `PartnerReferral.rawStatus` (the latest full webhook body / Get Status answer, as it came) and `statusHistory`
  (`[{status, at, source}]`), migration `20261127120000_partner_referral_status_history` (additive, idempotent; apply with
  `prisma migrate deploy`). Written by the webhook (`yubiWebhook.routes.ts`) and the poll (`yubiReferral.ts getReferralStatus`).
  Steps from before this shipped were not recorded. **Yubi's webhook carries no amount and no lender** (event id, the two referral ids,
  status, sequence); look at `rawStatus` after deploy to see whether Get Status does, and ask Yubi if not.
- **Customer status:** a referral the person WENT to (`appliedAt` set) counts as a lender application (`customerStatusDb.ts`): disbursed →
  Disbursed, sanctioned/signing/ready → Approved, application started → under review, application rejected → Rejected by lender; a lead,
  an offer or "no offers" says nothing. The furthest outcome across Aurix lenders and Yubi wins; detail reads "Yubi". So the shared numbers
  (`peopleMetrics`: new `approved`, `disbursed`) include it on every page. The lender chart's Aurix column is read with `{ yubi: false }`
  so the person is counted once, in the Yubi column.
- **Dashboard:** the fourth card is "Loans disbursed" (people; rupees only when a lender reported an amount). No `Loan` row or repayment
  schedule is created for a Yubi disbursal: we do not have the EMI schedule.
- **Admin:** customer page → Applications shows a "Through Yubi" block with the timeline; Yubi statuses in plain words and colours
  (`admin/src/lib/lists.ts`, same words as the server). The customer page's application table says "No offers", not "Rejected".
- **App:** My Loans shows "Disbursed" for a paid-out Yubi loan (`statusDisbursed`; it said "Approved"). Needs an app release.

---

## No percentage is ever shown above 100% (owner, 2026-12-01)

A percentage on any screen is a share of a whole, so it is never above 100% (or below 0%). Use the shared helpers, never an inline
`(a / b) * 100`: server `share()` (one decimal) and `wholeShare()` in `lib/peopleMetrics.ts`; admin `pct()` in `lib/format.ts` and
`shareText()` in `lib/downloads.ts`. All four cap at 100. A comparison that can pass 100 is said in words, not as a percentage:
"2.5 times the 7 days before" (`changeFromPrevious`), "More sign-ins than installs in this period" (`signInRateText`). The app's
repayment ring reads `progressPct` from `GET /loans/:id`, which is capped on the server. Interest rates (APR) are rates, not shares,
and are untouched. Tests: `peopleMetrics.test.ts` (every people number is divided by a group it belongs to), `downloads.test.ts`,
`format.test.ts`.

---

## Slack: daily snapshot and assistant use the admin's numbers (2026-11-29)

Two Slack features (`server/src/lib/slackSnapshot.ts` + `slackSnapshotFormat.ts`; `slackBot.ts` + `modules/slackBot.routes.ts`,
setup in `docs/SLACK_ASSISTANT_SETUP.md`). **The daily snapshot posts from PROD since 2026-11-30** (`SLACK_SNAPSHOT_WEBHOOK` in the prod box's `~/secrets/server.env`,
channel `swiftloandailyupdates`). Until 27 Nov it was posted by the DEV server with dev test data (674 downloads, 257 users), which
is why its numbers never matched the admin; it stopped when the dev deploy broke. **Remove the webhook from the dev box's env when
dev is repaired, or both servers will post.** The assistant is still OFF on prod (`SLACK_BOT_TOKEN` / `SLACK_SIGNING_SECRET` /
`ANTHROPIC_API_KEY` unset; `/api/slack/events` answers 503).
- **The message shows the Dashboard's numbers** (`lib/peopleMetrics.ts`, same slice). Lines: App downloads, **Customers** (was "Users
  onboarded" = every `User` row, including numbers that never entered their OTP), Leads captured, Applications, **Amount requested**
  (each person's latest request; was the sum of every application), People who got offers, **Approved by a lender** (approved and not
  paid out; a disbursed loan is no longer counted here too), **Loans disbursed** (people, Yubi included; was the empty `Loan` table),
  Disbursed amount ("not reported by the lender" when a loan is disbursed with no amount), Meta ad spend (not wired). Last line:
  "Checked eligibility → disbursed: X% (n of m people)".
- "Today" for approvals / disbursals = an Aurix `LenderApplication.approvedAt|disbursedAt` today plus a Yubi referral whose stored
  status history reached that step today (`yubiDecisionsSince`, pure, tested).
- A failed webhook post is retried every 15 minutes (`retryDue`), not every minute: each try recomputes every number.
- **Assistant:** `get_metrics` returns the same figures plus `people` (checked, got offers, no offers, tapped Apply, applied with a
  lender, rejected, approved, disbursed). Its dashboard list (`DASHBOARDS`) holds only pages that exist; `slackBot.test.ts` fails if a
  listed admin page is removed. Links are given only when `ADMIN_DASHBOARD_URL` is set (never localhost).
- Tests: `server/src/lib/slackSnapshotFormat.test.ts`, `slackBot.test.ts`, `slackVerify.test.ts`.

## Slack snapshot: three posts a day (owner, 2026-11-30; built locally, NOT deployed yet)

The single 7 AM post counted "today" from midnight India time, so it showed only midnight to 7 AM (+8 downloads on a day that had 277).
Now three posts (`slackSnapshotFormat.ts slotDue`, `SLOT_WINDOW`, pure and tested; `slackSnapshot.ts`):
- **Morning, 7:00 AM:** all-time totals + **yesterday's full India day** ("+277 yesterday"; the heading names that date).
- **Afternoon, 1:00 PM** and **evening, 6:00 PM:** all-time totals + **today's count so far** ("+66 today", "till 1:00 PM").
- Times are Admin → Timings → Tracking: `slack.morningAt` (420; env `SLACK_SNAPSHOT_AT_IST` is only its starting value), `slack.middayAt` (780),
  `slack.eveningAt` (1080). Keep them in order.
- Each post goes once per India day, with its own marker in `PlatformSetting` (`slack.snapshot.lastSentDay` = morning, the old key, so a
  deploy never re-posts it; `.midday`, `.evening`). A post's turn lasts until the next post's time: a missed one is sent late inside its turn
  and skipped after it, so a server that was down never posts two in a row. On the day of the deploy, the post whose turn is open goes at once.
- `gatherSnapshot(now, window)`: `'today'` (default; the Slack assistant always uses it) or `'yesterday'`. The metric field is `period`
  (was `today`); the assistant's JSON still says `today`.
- Admin endpoints take `?slot=morning|midday|evening` (default midday): `GET /api/admin/slack-snapshot/preview`, `POST …/test`.
- **Lines, in the owner's order (13; do not reorder without the owner):** Customers, Applications, **Checked eligibility**, Leads captured,
  People who got offers, Amount requested, **No offers found**, **Tapped Apply, not confirmed**, **Applied with a lender**, Approved by a lender,
  Loans disbursed, App downloads, Disbursed amount, then the conversion line. The four in bold were added on 2026-11-30 and **Meta ad spend was
  dropped** (always ₹0 until it is wired; `metaSpend` stays in the metrics for the
  assistant). Totals are `peopleMetrics` (`checked`, `noOffers`, `tappedApply`, `appliedLender`). Window counts, each person once: checked / got
  offers / no offers = people who sent an application in the window (offers on any of them; else told "no offers"); tapped Apply / applied with a
  lender = people who tapped Apply in the window, split by whether the lender has confirmed since (`lenderStepsInWindow`, Yubi included).
- Tests: `server/src/lib/slackSnapshotFormat.test.ts`. Dry run on live prod numbers (read-only, nothing posted) matched a direct count of 29 Nov.

---

## Support tickets are a conversation, and the customer is emailed (phase 1, 2026-12-01)

Plan (owner approved phase 1 on 2026-12-01): support runs through the Google Workspace mailbox **support@swiftloan.ai**. Phase 1 (built):
mail going OUT to the customer and the conversation. Phase 2 (not built): READING the mailbox (an emailed answer joins its ticket, a new
mail becomes a ticket). Phase 3: ticket list + conversation in the app, push/SMS for customers with no email. Phase 4: deadlines, grievance
escalation, assignment, saved replies. This replaces the "one `adminNote`, only our team is emailed" behaviour described under "Support tickets" above.
- **Table `TicketMessage`** (migration `20261201120000_support_ticket_conversation`, additive and idempotent; apply with `prisma migrate deploy`,
  **with the code**). The ticket's own `body` is the opening message; rows are everything after: `author` `customer | team | system`, `channel`,
  `body`, `adminId`, and the email copy's `emailTo / emailSentAt / emailError / emailMessageId`. New `SupportTicket` columns: `contactEmail`,
  `source` (`website | app`, from `surfaceOf`), `ackEmailSentAt / ackEmailError`, `lastMessageAt / lastMessageBy`. The migration turns each old
  `adminNote` into the ticket's first team message. `adminNote` is still written (the latest team reply) for older website builds.
- **Rules: `server/src/lib/supportThread.ts`** (pure, tested): `statusAfter` (a customer message reopens a resolved ticket; a team reply moves
  open → in progress; reply-and-resolve → resolved), `ticketSubjectLine` (`[SL-T-00042] subject`, `Re:` on later mails), `threadIds`
  (Message-ID of the first mail = `<ticket.<id>@swiftloan.ai>`, later mails answer it; worked out, never stored), `cleanEmail`, `customerThread`
  (the customer sees only id / author / body / time of customer and team messages; never our status lines, the admin or the email state),
  `awaitingTeam`. DB side: `lib/supportDesk.ts`. A message is ALWAYS saved first and mailed after; the mail's outcome is written next to it.
- **Customer mails: `lib/supportCustomerMail.ts`** (pure builders, tested): `ack` ("we got your ticket", sent once), `reply`, `resolved`.
  The address is typed on the form (`email` on `POST /api/support/tickets`, else `User.email`) and is NOT proven, so these mails carry only the
  ticket's own words: no phone, account, application or loan detail, and they never write to `User.email`. `ack` and `resolved` carry
  `Auto-Submitted: auto-generated` (so an out-of-office does not answer them); a reply a person wrote does not. Reply + resolve = ONE mail.
  English only for now. Team mails (`lib/supportTickets.ts`): new ticket (as before) and "customer replied / reopened" (`buildFollowUpEmail`).
- **Customer API:** `GET /api/support/tickets[/:id]` now return `messages` and `contactEmail`; `POST /api/support/tickets/:id/messages {body}`
  adds a message (10 per 10 min, 50 a day per customer; 2,000 characters).
- **Admin API (`adminSupport.routes.ts`):** `POST /:id/reply {body, resolve?}` (returns the email outcome `{hasEmail, sent, to, reason}`),
  `POST /:id/messages/:messageId/resend`, `POST /:id/resend-ack`, `PATCH /:id {status}` (status only now; marking resolved mails the customer
  once and writes a `system` line), `GET /` takes `awaiting=1` and rows carry `awaitingReply`, `GET /summary` has `awaitingReply`.
- **Screens:** admin Support panel shows the conversation, "Send reply" / "Send and resolve", each reply's email state with "Send again", and a
  "Waiting for our reply" tile + filter. Website `/account/support`: optional "Email for replies" on the form, the conversation under each
  ticket and an "Add a message" box (`data-voice-gate="send-ticket-message"`). The app is unchanged (phase 3).
- **Nothing is emailed until the mailbox is set on the server** (`SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER`, `SMTP_PASS` = an app
  password of support@swiftloan.ai, `MAIL_FROM`, `SUPPORT_NOTIFY_TO`, plus `WEBSITE_URL` and `ADMIN_DASHBOARD_URL` for the links): none of these
  are in the deploy files. Also still to do in DNS (checked 2026-12-01: MX = Google, DKIM present with a 1024-bit key, **no SPF, no DMARC**):
  add SPF `v=spf1 include:_spf.google.com ~all` and a DMARC record, or the mails can land in spam. One Workspace mailbox sends about 2,000
  mails a day: support only, never reminders or marketing.
- **Team alerts are copied to `SUPPORT_NOTIFY_CC` (owner, 2026-12-10).** Prod has `SUPPORT_NOTIFY_TO=support@swiftloan.ai` and sends FROM
  support@, and Gmail files mail an account sends to itself only under **Sent**, so the alerts went out ("✓ sent" on the Support page) but reached
  nobody's inbox. `SUPPORT_NOTIFY_CC` (comma-separated, server env) is CC'd on every team alert (new ticket, customer replied / reopened, and the
  admin's resend): `supportAlertRecipients()` in `lib/supportTickets.ts` (tested; an address in both is sent once; CC alone becomes To).
  Customer-facing mails are never copied. Set it in `~/secrets/server.env` on prod and restart the API container.
- **Not checked against real Gmail:** Gmail's SMTP may replace our Message-ID with its own, in which case the customer's mail client groups the
  mails by subject only. The `[SL-T-…]` subject is what phase 2 matches on, so nothing depends on it; phase 2 (Gmail API) settles it.
- **Env values may be quoted.** Dev and prod hand `~/secrets/server.env` to the container with `docker run --env-file`, which keeps quotes as part
  of the value. `mailEnv()` (`lib/mail.ts`) drops one pair of quotes for every mail setting, a bare `MAIL_FROM` address is shown as
  "SwiftLoan Support" (`fromHeader`), and spaces in a Gmail app password are ignored. `ADMIN_DASHBOARD_URL` is also read by the Slack assistant.
- **The app raises only ONE kind of ticket** (Profile → Consent & Privacy → data export request, `api.createTicket`). The app's Help screen
  buttons (topics, past tickets, chat, call, email) show a "coming soon" toast; a general "raise a ticket" in the app is phase 3.
- "Send again" on a reply that already went out gives the copy its own Message-ID (a mailbox may drop a second mail with a known ID).
- Tests: `server/src/lib/{supportThread,supportCustomerMail,supportTickets}.test.ts`, and `cd server && bash scripts/journey/run-support-thread.sh`
  (58 checks: throwaway DB built by `migrate deploy`, the real routes over HTTP, a fake mail server on localhost; nothing real is sent).
  Walked through by hand on 2026-12-01 on the real website and admin screens against a throwaway DB and a local mail catcher: raise with
  email, reply, customer answer, reply-and-resolve, reopen, grievance with no email. A real send through the mailbox was checked separately
  (three sample mails to the owner). Not yet seen on dev/prod: a real ticket end to end, and the team alert arriving in the support inbox
  (it is sent from support@ to support@).

---

## Every user id column is a real foreign key (2026-12-02)

`User`, `Customer` and `Lead` were joined only by phone and two plain-text ids the database never checked, so rows kept
pointing at deleted accounts (prod: 14,984 ActivityEvent, 431 OnboardingFunnel, 195 PanRecord, 32 Session, 15 Customer,
1 AppDownload). Migration `20261202120000_user_foreign_keys` (idempotent; **deploy with the code**, `prisma migrate deploy`)
empties those orphan ids (no row is deleted), indexes `Lead.convertedUserId` / `AppDownload.matchedUserId`, and adds
foreign keys to `User(id)`:
- **SET NULL on account delete:** `Customer.userId`, `Lead.convertedUserId`, `AppDownload.matchedUserId`, `Session.userId`,
  `ActivityEvent.userId`, `OnboardingFunnel.userId`, `PanRecord.ownerUserId`.
- **CASCADE:** `PartnerReferral.userId`, `RevasureLead.userId` (required columns; account deletion already deletes them).
- **No foreign key on purpose:** `AuditLog.userId` (the audit trail outlives the account).
A login token outlives an account deleted a moment ago, so writes with a gone id are skipped, never a 500: `resolveCustomer`
(`lib/journey.ts`) drops an id with no account, the tracking routes catch P2003, and `/track/install` only keeps a
`user_id` that names an existing account. Account deletion (`crmErasureOps`) is unchanged and still deletes the tracking rows.
Every `Customer` on prod already had a `userId` (3,424 of 3,424), so nothing needed backfilling.
Because the migration empties `Customer.userId` of a deleted account, "Account deleted" (`customerStatusDb.ts`) is now
also decided by "no account + an `otp_verified` journey event" (only an account can verify an OTP); on the 2 Dec copy that
keeps all 14 such customers on "Account deleted". Migration ran on a full copy of prod in under 7 seconds.

## Unverified numbers are never counted or shown in the admin (owner, 2026-12-02)

People who asked for an OTP and never entered it are left out of EVERY admin count, card, graph and list. There is no
switch to show them: the Customers page's `?otp=unverified` view and the `?otp=all` lookups (Notify picker, voice tool) are
gone, and `customerOtpWhere()` ignores its argument. Rules in `server/src/lib/listFilters.ts`: customers →
`customerOtpWhere()` / `VERIFIED_CUSTOMER_SQL`; accounts → `VERIFIED_USER` (`User.phoneVerified`). On prod both pick out the
same 223 people (2026-12-02). Dashboard "People per day" → **Users** (was "Registered") now counts customers by the India day they first
appeared (the Total customers card's rule), so all dates = the card and 1 Dec = the Customers page (157). Also filtered:
`/dashboard/active-today`, `/dashboard/realtime` activeToday, overview `totalUsers`, `/users`, `/dashboard/graphs`.
Not filtered on purpose: the Alerts log (messages really sent, e.g. the "never entered your code" SMS), Leads and App Downloads.
The earlier notes about the "Unverified numbers" toggle describe the removed view.

## Count audit fixes (2026-12-02)

A parallel audit of every admin number found twelve places that disagreed; all now follow "One counting rule" above.
- **Dashboard pie** = people once (`overallFromPeople`, `dashboardGraphs.ts`): slices from each person's full status (cards' numbers;
  someone a lender rejected is in Rejected only), split by who decided (Aurix side alone vs Yubi). **Lender chart:** Yubi and Revasure are
  people too (latest referral / lead per person). Yubi's own status beats our hand-off `failed` flag (chart and chip agree).
- **People per day boxes** = people who checked eligibility in the range, by CURRENT status: "All dates" equals the cards. Daily "no offers"
  and Slack's use `NO_OFFERS_APP_SQL` (`customerStatusDb.ts`), the same states as customer status `no_offers`.
- **Customer status** reads each person's latest application that went past filling in details (a new draft no longer hides a checked person).
- **Leads captured** = distinct numbers (`lib/leadCounts.ts`, Dashboard + Slack). New leads link to an existing account at creation; the
  `20261202120000_user_foreign_keys` migration backfills `Lead.convertedUserId` by phone.
- **Admin dates** are India days everywhere (`admin/src/lib/period.ts`, `lists.ts dayBoundIso`); Today / 7 / 30 days have no end, so a page
  left open keeps showing new rows. "Last 7 days" = today + 6 India days (Dashboard rule).
- **API & Webhook Errors** tiles are counted in the database with the list's own filters (`apiErrors.ts facetWheres`); the classes add up.
- **Installs from our links** tab = the "Our links" source rule (`installAnalytics.ts LINKED`).
- **Aurix chips** (`listFilters.ts aurixChipWhere` / `aurixChipOf`): an application with an applied offer goes by the lender's furthest
  progress; only one without uses its stored status. Chips never overlap and add up to All. Known: "Tapped Apply" is applications by
  `Offer`; the Dashboard's people number reads `LenderApplication` (182 vs 169 people on the 2 Dec copy).
- **Daily activity: "Applied to offers" replaces "Checked eligibility" (owner, 2026-12-02).** Line = people who tapped Apply on a lender's
  offer that India day (`LenderApplication.appliedAt`, plus Yubi `PartnerReferral.appliedAt`), once per day; box = once over the range
  (`appliedOffers` in `/dashboard/people-daily`). Got offers / No offers % still use the checked people (`totals.applied`, not shown). All
  dates = 347 on the 2 Dec copy vs 339 Tapped Apply + Applied cards: 8 people went to Yubi and Yubi has reported no outcome, so their status is still "No offers".
- **Header cards that tally (owner, 2026-12-09), the SAME six on the Dashboard and the Customers page** (`admin/src/components/PeopleCards.tsx`;
  numbers from `stats.people.cards` / `/customers/metrics` → `cards`, rule `CARD_GROUPS` in `server/src/lib/peopleMetrics.ts`, tested):
  Total customers ("<n> not applied yet") · Applied (= checked eligibility, % of total) · Offer received (offers ready, tapped Apply, lender
  application failed) · In progress (under review + approved; "<n> ready to disburse") · Disbursed ("By <lender>"; Yubi names no lender) ·
  Rejected (no offers + Aurix and Yubi both said no + rejected by a lender + offers check failed / still checking). Every applicant is in exactly
  ONE of the last four, so they add up to Applied, and Applied + not applied = Total (9 Dec copy: 264 + 191 + 1 + 3,288 = 3,744; + 676 = 4,420).
  The card "Rejected" is wider than `METRIC_STATUSES.rejected` (lender decisions only), which Slack, the daily graph and the lender chart keep.
  It includes ~1,374 people Aurix said no to whom Yubi has not answered yet: one moves to Offer received if Yubi later makes an offer.
  "Amount requested" left the cards; `rejectedBy` / `disbursedBy` (`rejectedSourceOf` / `disbursedLenderOf`) are still returned by the API.
- **Daily activity: Today / Yesterday chips (2026-12-02).** `days=1` = today, `day=yesterday` = the India day before (worked out on the
  server, `dailyWindow`). A one-day range comes back per HOUR (`hourly: true`, points `YYYY-MM-DDTHH:00`, India time; today stops at the
  current hour) and the graph's scale rounds to 10s. The boxes still count each person once over the day.
- **Daily activity: "joined earlier" tag (owner, 2026-12-02).** Applied to offers / Got offers / No offers carry a small grey tag
  "↺ N joined earlier" = people in that box who were already customers before the range started (came back in it), so the boxes do not
  look like they should add up to Users (1 Dec: 157 users; 165 checked, 39 of them older). `totals.earlier` in `/dashboard/people-daily`;
  hidden when 0 (always 0 for "All dates"). Users never has one.
- **Daily activity: "Not checked yet" and "Check failed" boxes + a reconciliation line (owner, 2026-12-02).** Both hidden until clicked.
  Not checked yet = the range's NEW users whose status is before the eligibility check (`NOT_CHECKED_STATUSES`; line by the day they
  joined). Check failed = people who checked in the range whose status is `offers_failed` / `checking_offers` (`CHECK_FAILED_STATUSES`;
  carries the "joined earlier" tag). Under the boxes, one line places every new user (`newUsers`, `newUserPlace` in `dashboardGraphs.ts`,
  tested): got offers · no offers · check failed · not checked yet · checked after this period (counted in the next) · deleted/do-not-contact.
  1 Dec: 2 · 122 · 2 · 29 · 2 = 157.
- **Daily activity box order and defaults (owner, 2026-12-02, final):** Users, Not checked yet, Applied to offers, Got offers, No offers,
  Check failed. The graph opens with Users, Got offers and No offers; the other three are hidden until clicked.

## Support phone number: one setting, `SUPPORT_PHONE` (owner, 2026-12-02)

The support number (`+91 80654 81266`) is set ONLY in the server env `SUPPORT_PHONE` and is written in no source file. `server/src/lib/supportContact.ts`
(pure, tested) tidies it into `{ display: "+91 80654 81266", tel: "+918065481266" }`; `GET /api/config/features` returns it as `supportPhone` (null when unset).
- **Website:** `lib/supportContact.ts` (`useSupportPhone`, fetched once per page load). `/account/support` "Call us" row and the Compliance page's
  grievance phone line (`components/site/SupportPhoneLine.tsx`) show it as a tap-to-call link, and show NOTHING when the server gives none.
- **App:** `state.supportPhone` (from `api.features()` at launch); the Help screen's Call row shows it and opens the dialler, hidden when none. Needs an app release.
- **Emails:** `supportPhone()` is ready for the email header; the new email design is not applied yet (waiting for the owner's OK).
- Removed placeholders: `1800-123-4567` (website Support), `1800-000-0000` (Compliance), `1800-SWIFT-LOAN` (app). The words "toll-free" went with them: the real number is not toll-free.
- Set it on dev and prod in `~/secrets/server.env` (no quotes, no spaces: `SUPPORT_PHONE=+918065481266`); until then no phone line shows anywhere.
- Still wrong and NOT changed: the app Help screen's email `care@swiftloan.com` and office "Mumbai, India" (`src/i18n/strings.ts`).

- **Amount requested = each person once at their LATEST request (owner, 2026-12-02, final).** One rule, `lib/amountRequested.ts
  sumRequestedAmount`, used by the Dashboard card and the Slack message (total and period); drafts / PAN-pending are not requests.
  Highest (₹46.32 Cr on the 2 Dec copy, 73 people at the ₹15 lakh maximum) and lowest (₹28.83 Cr) were tried the same day and dropped.

## Email: the one design, optional verification, and emails written in admin (2026-12-02)

- **One design for every email (`server/src/lib/mailLayout.ts`, tested):** white card, thin border and soft shadow; logo (`<WEBSITE_URL>/icon.png`, never
  localhost) + "SwiftLoan" top-left; "Support", the sending address and `SUPPORT_PHONE` top-right; body; office address at the bottom (`OFFICE_ADDRESS`,
  env `SUPPORT_ADDRESS` replaces it). The six ticket emails, the verification code email and the admin-written email all use it. Gmail drops the shadow.
  The round sender picture in Gmail is the Google account's profile photo, not something the email sets.
- **Customer emails today:** only support tickets (we got it / reply / reply + resolved / resolved, plus "send again"), the verification code, and an
  email an admin writes by hand. Nothing else emails a customer. Ticket emails do NOT need a verified address (owner, 2026-12-02).
- **Optional email verification.** `POST /api/users/me/email/verify/request {email?}` (saves a typed address as unverified, emails a 6-digit code valid
  10 min; 3 per 10 min, 10 per day) and `…/confirm {code}` (5 wrong tries kill the code) set `User.emailVerified`. Table `EmailVerification` (migration
  `20261202130000_email_verification`, additive; code stored hashed; apply with `prisma migrate deploy` with the code). Every writer of `User.email` goes
  through `emailChangePatch`: a changed address is unverified again. Rules `lib/emailVerification.ts`, DB `emailVerificationDb.ts`, routes
  `modules/emailVerify.routes.ts`. Screens: website `/account/profile` (`components/account/EmailVerify.tsx`) and the app Profile
  (`src/components/EmailVerifyModal.tsx`; needs an app release). It is never required and never nagged.
- **Emails our team writes (verified addresses only).** `GET /api/admin/email/customers/:customerId` → `{email, verified, canSend, reason}`;
  `POST …/send {subject, body}` (admin / super admin; 20 per admin per 10 min, 5 per customer per day; refused for no account, no email, not verified,
  mail not set up, do-not-contact). Rules `lib/adminEmail.ts`, DB `adminEmailDb.ts`, routes `modules/adminEmail.routes.ts`. Each one is a
  `MessageDelivery` row (channel `email`, kind `admin_email`), so it shows in Admin → Alerts and the customer's Alerts tab as type **Email**
  (outcome `sent`/`failed`: a mail server reports nothing after accepting). `/api/admin/messages` reads only WhatsApp and SMS rows.
- **Email to a TYPED address (owner, 2026-12-02).** The Email tab's "Send it to" switch: *Customer picked above* (verified address only) or
  *Type an email address* (address + optional name; no customer and no verification needed). `POST /api/admin/email/direct/send {email, name?, subject,
  body}` (`sendTypedEmail` in `adminEmailDb.ts`): refused only when mail is not set up or the address belongs to a do-not-contact customer; 5 per address
  per day, 20 per admin per 10 min; its footer says "from SwiftLoan Support… if it was not meant for you, please ignore it" (never "you verified").
  Recorded like the others (`meta.typed`), and on the owner's Alerts tab when the address matches an account. `GET /api/admin/email/status` → `{mailConfigured}`.
  When a picked customer cannot be emailed, the reason shows at the TOP of the form with a "Type an email address instead" link that fills in their address.
- **Admin screens.** Send Notification (`/notify`) is one customer picker + tabs kept as `?tab=`: WhatsApp or SMS, WhatsApp, SMS, **Email** (subject,
  message, preview, confirm). Customer page → Alerts tab has an **Email** chip and button (`components/email/EmailCompose.tsx`); the other four buttons'
  rules are unchanged. "This number is not on the test list" = a test-number list is saved in Admin → Timings (`install.allowedNumbers` /
  `calls.allowedNumbers`); emptying it also lets the AUTOMATIC messages go to everyone, so it was left alone.
- One support mailbox sends about 2,000 mails a day: codes, tickets and hand-written emails fit; bulk notifications would need a sending service.
- Tests: `server/src/lib/{mailLayout,emailVerification,adminEmail,alerts}.test.ts`, `cd server && bash scripts/journey/run-email-verify.sh` (50 checks,
  throwaway DB, fake mail server), `admin/src/lib/notify.test.ts`, `website-next/src/lib/emailVerify.test.ts`, `__tests__/emailVerify.test.tsx`.
  NOT seen in a browser or on a phone yet (another session's admin dev server was using `admin/.next` on 2026-12-02).


## WhatsApp cut down to two things (owner, 2026-12-02)

- **Main drop-off journey:** one WhatsApp 1 day after the person stopped, one more on day 3, and a last SMS on day 7 (row `sms` 10080,
  owner 2026-12-02; saved on prod in the shared schedule and the three stage timelines); nothing else. Code defaults:
  `dropoff.schedule` = WhatsApp 1440 + 4320 min, `dropoff.dailyDays` = 0 (no 7 AM dailies). The SMS follow-up (`dropoff.smsFallback*`, now 3 hours (`smsFallbackMinutes` 180, saved on prod too)
  after each WhatsApp) is unchanged. Saved on prod the same day: those two values, and the stage timelines `otp_verified` / `eligibility_started` /
  `offer_viewed` have their WhatsApp rows replaced by 1 day + 3 days; their calls were KEPT (owner's choice).
- **Switched off on prod:** the website welcome WhatsApp (`welcome.sendEnabled`) and the immediate "no offers" WhatsApp (Stage outreach →
  messages → `noOffers`). The welcome SMS is still on.
- **"Sorry we missed you" WhatsApp:** own switch `dropoff.missedNoteEnabled` (default **off**); before it rode on `dropoff.sendEnabled`.
- **App link asked for on a call:** SMS at once, the WhatsApp `calls.linkWhatsappDelayMinutes` (5) later (0 = both at once). Queued as an
  `OutboundRequest` (kind `agent_link_whatsapp`, pending) and sent by job `agent-link-whatsapp` (every minute, not a nudge job); the dispatch
  worker skips that kind. Test: `bash scripts/journey/run-agent-link.sh` (section 9).

---

## Cost analysis → Meta ads (built 2026-12-04; needs `META_ADS_TOKEN` + the migration)

Sidebar **Cost analysis** (`/costs`, one tab per paid service; only **Meta ads** so far, `admin/src/app/(dash)/costs/meta`). Every admin sees it (no
super-admin gate). Read-only: the server only ever calls the Marketing API with an `ads_read` system-user token.
- **Fetch, store, read locally.** Job `meta-ads-sync` (`lib/metaAdsSync.ts`, every `meta.syncEveryMinutes` = 30) pulls Insights at ad level per day
  (`use_unified_attribution_setting=true`, so numbers equal Ads Manager), four breakdowns (age+gender, region, placement, device), reach per preset period
  (reach cannot be added up across days, so a custom range shows none), campaigns/ad sets/ads with status + budget, and the account's lifetime
  `amount_spent`. First run backfills from the account's start; then today + 2 days, and once a night after 03:00 the last `meta.restateDays` (28) are
  re-read because Meta keeps crediting late installs. Each window is REPLACED (delete + insert in one transaction), never added to. Paging by the `after`
  cursor only; retries on rate limits/5xx; a token or API error is recorded in `MetaSyncRun` + `ApiLog` (`meta_ads`, token stripped) and the stored data stays.
- **Tables** (migration `20261204120000_meta_ad_costs`, additive, idempotent; deploy with the code): `MetaAdAccount`, `MetaAdObject`, `MetaAdDaily`,
  `MetaAdBreakdownDaily`, `MetaAdReach`, `MetaSyncRun`. Pure rules: `lib/metaAds.ts` (tested). Reads: `lib/metaAdsRead.ts` (only local tables, 5 s
  statement timeout, 60 s cache cleared by each sync).
- **Money:** Insights spend is rupees as Meta sends it (2 decimals, shown with paisa-level decimals); budgets and `amount_spent` come in minor units and are
  converted ONCE on the server (`budgetToRupees`). Spend is shown WITHOUT GST; "with GST" uses `meta.gstPercent` (18).
- **Tally on the page** ("Do the numbers add up?"): stored spend vs Meta's lifetime total (match within ₹1), and Meta's installs vs App Downloads' Meta ad
  installs for the SAME India days (`installWindow`, campaignId `meta_*`, our-link installs excluded; `meta_ads_estimated` shown apart). Meta's count is
  usually different (view-through, iPhones); the page explains why. Cost per new customer = spend ÷ ALL new verified customers (Meta can't name the person).
- **API** (`modules/adminCosts.routes.ts`, `/api/admin/costs/meta/…`): `overview`, `campaigns/:id`, `breakdowns`, `dashboard`, `sync` (GET runs; POST = sync
  now, 409 when not configured, 429 within 2 min of a run). Dashboard strip: `components/costs/MetaAdsStrip.tsx`, three cards under the header cards,
  all since the ads started: Total spent, Installs (Meta's count), Average cost per install (owner, 2026-12-04: no today/yesterday on the Dashboard).
- **Env:** `META_ADS_TOKEN` (required; unset = page says "not connected"), `META_AD_ACCOUNT_ID` (default `1045135878411956`), `META_GRAPH_VERSION`
  (v23.0), `META_ADS_ENABLED=false` switches it off, `META_GRAPH_BASE_URL` for tests only.
- Tests: `server/src/lib/metaAds.test.ts`, `admin/src/lib/metaCosts.test.ts`, `cd server && bash scripts/journey/run-meta-costs.sh` (throwaway DB, fake
  Graph server: tally, replace-not-add, paging, rate-limit retry, bad token, sync 202/409/429). The check sets `META_ADS_TOKEN=''` (not deleted), because
  dotenv refills a missing key from `server/.env`, which may hold the real token.
- **Checked against the real account (local, 4 Dec 2026, system user `swiftloan-admin-readonly`, app `swiftloan` 1669156655221818 with the
  "Measure ad performance data with Marketing API" use case, `ads_read` only):** first sync 2,482 rows / 25 calls / 17 s; every day 4 Nov-4 Dec equals Meta's
  account-level answer (spend, installs, impressions, clicks) and both campaigns equal Meta's campaign level.
- **Install reconciliation on LIVE prod (4 Dec 2026 11:54 IST, read-only):** 4,719 installs = 22 our links + 1,378 Play-named Meta + 1,619
  estimated + 35 Google Ads + 1,665 direct (adds up). Meta vs ours by India day, 18 Nov-4 Dec: Meta 2,448, ours 2,997 (×1.22; every day between ×1.12
  and ×1.38; 27 Nov-3 Dec 1,002 vs 1,212). All 546 kept Play referrers carry Meta's ad details; 531 distinct, i.e. 15 rows repeat a click.
- **Earlier pass (prod copy up to 2 Dec 14:35 IST, India days):** every Meta install is Android (Meta reports no iPhone
  installs). Google Play names Meta on ~22% MORE installs than Meta counts (27 Nov-1 Dec: 825 vs 676; 27-29 Nov: 529 vs 429). All 231 kept Play
  referrers carry Meta's encrypted ad details, so they are real ad clicks; Meta counts fewer (its attribution window, first installs only, and it dates
  an install by the ad impression). 5 installs share a referrer with another one minutes apart (reinstalls or a second claim). The 1,619
  `meta_ads_estimated` rows (18-26 Nov) sit ~15% above Meta's own count for those days, in line with that gap. Per-campaign: not checkable until
  `META_INSTALL_REFERRER_KEY` is set on prod (0 of 231 decoded). Note: an earlier "518" for 27-29 Nov counted UTC days; `installedAt` is UTC,
  so India days need `"installedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata'`. Meta's `amount_spent` trails TODAY's live
  spend (it equalled the days up to yesterday to the paisa), so `spendTally` accepts a total between "up to yesterday" and "with today" (`notBilledYet`).
  Comparisons with "the period before" are only shown when the ads ran for all of that period.
- **Two install counts, one wording (owner, 2026-12-04: the team kept comparing App Downloads with Ads Manager).** Every page that shows
  Meta installs names them the same way (`admin/src/lib/metaCosts.ts` `META_COUNT_LABEL` / `OUR_COUNT_LABEL` / `twoCountsText`, tested;
  component `components/costs/MetaTwoCounts.tsx`): **Meta's count (Ads Manager)** = installs within 1 day of the ad (our ad sets'
  attribution window; use it for cost per install) and **We recorded from Meta ads (Google Play)** = every install Play named a Meta ad on,
  even days later, plus the 18-26 Nov estimates. Shown on App Downloads (card "Installs from Meta ads: two counts", from
  `GET /api/admin/installs/overview` → `metaCompare {meta, ours, estimated}`, only when the filters cover every Meta install: all sources
  or "ads", not iPhone only; rules `showsMetaCompare` / `ourMetaInstalls` in `installAnalytics.ts`, Meta's number from `metaInstallsBetween`),
  on Cost analysis (KPI foot + "Two counts" check) and on the Dashboard strip (`/costs/meta/dashboard` → `ourInstalls`). Ours is usually higher.
- **A repeated ad click is counted once.** Google Play gives a reinstall the same referrer text, and each claim used to add a row (15 repeats on
  prod). `AppDownload.playReferrerHash` (md5 of `playReferrer`, migration `20261204130000_app_download_referrer_hash`, additive, backfills the
  hash; deploy with the code) is looked up in `claimInstall` first, and a known click returns the existing row. Old repeats were not deleted.
- Not built: Vox (WhatsApp/SMS) and Digitap costs. WhatsApp per-message pricing from Meta needs the WABA, which sits in Vox's portfolio, not ours.
- **Prod state (2026-12-07):** the three 2026-12-04 migrations (`meta_ad_costs`, `app_download_referrer_hash`, `wa_campaigns`) are ALREADY applied on prod (run by hand
  before the deploy so a local server could read prod); `migrate deploy` finds nothing left. First run on prod data: "new customers" (`metaAdsRead.ts newCustomers`)
  took 6.1 s with the per-customer EXISTS form of the verified-customer rule and hit the page's 5 s limit; it now uses two set lookups (same count, ~0.1 s).
- **`JOBS_DISABLED=true`** (server env) starts no background job at all, not even the seeding of stall rules: for a local server pointed at a shared database
  (`NUDGES_DISABLED` alone still leaves the dialler, Slack, link and campaign jobs running). Never set it on a real server.

---

## WhatsApp Campaigns in admin (built 2026-12-04; owner asked for it after Vox's campaign upload failed)

Sidebar **WhatsApp Campaigns** (`admin/src/app/(dash)/campaigns`: list, `new` wizard, `[id]` control page). One approved template to an
uploaded sheet, paced, started now or scheduled. This is NOT the removed outbound-call `Campaign` feature (see "Removed features"); guide: `docs/WHATSAPP_CAMPAIGNS.md`.
- **Tables** `WaCampaign`, `WaCampaignRecipient` (migration `20261204140000_wa_campaigns`, additive, idempotent; deploy with the code).
- **Rules: `server/src/lib/waCampaign.ts`** (pure, tested): sheet reading (xlsx/xls/csv, heading row optional), Indian numbers only, rows left out
  with a reason (missing / invalid / repeated number, empty variable), variable sources (a column or the same text for everyone), allowed actions per status
  (`draft | scheduled | running | paused | completed | cancelled`). **Pace = every `intervalSeconds`, up to `concurrency` messages** (default 10 s, 1; limits 1-3600 s, 1-50).
- **Sender: `lib/waCampaignRunner.ts`**, job `wa-campaign` every 2 s (NOT in `NUDGE_JOBS`: an admin starts it by hand, so `NUDGES_DISABLED` does not stop it).
  A slot is claimed with one UPDATE on `nextSendAt` (set to send time + interval, so two batches are never closer than the interval), recipients with
  `FOR UPDATE SKIP LOCKED` and marked `sending` BEFORE the send: a crash can lose a message, never send one twice (a row stuck in `sending` for 3 min is closed as failed).
  Only a "too fast" refusal goes back to `pending`. Five failures in a row pause the campaign with the reason. Do-not-contact (`Customer.currentStage = 'lost'`)
  is left out at upload and again at send time. Calling hours are respected unless switched off per campaign. Sends go through `sendWhatsAppTemplate`
  (kind `campaign`, reference `wac:<recipient id>`), so they are in Alerts and follow delivery reports; the test-number list does not apply.
- **API** `/api/admin/wa-campaigns` (`modules/adminCampaigns.routes.ts`): `POST /parse`, `POST /` (file + `config` JSON → draft), `GET /`, `GET /:id`,
  `GET /:id/recipients`, `PATCH /:id` (pace, calling hours; also while running), `POST /:id/test|start|pause|resume|cancel|retry-failed`, `DELETE /:id`. Writes need CAN_WRITE.
- Tests: `server/src/lib/waCampaign.test.ts`, `admin/src/lib/campaigns.test.ts`, `cd server && bash scripts/journey/run-wa-campaign.sh` (35 checks: throwaway DB,
  fake sender, a clock moved by hand). Screens walked through locally with a fake list; **no real send has been made through it yet** (local has no Vox connection).
- Local run with real Vox: launch config `server-campaigns` (sets `NUDGES_DISABLED=true` so the automatic senders stay off once the Vox connection is saved locally).

---

## Yubi: one record per person, counted everywhere (owner, 2026-12-07)

Yubi was sent a new referral for EVERY application (6,582 referrals for 3,576 people on prod; 1,498 people sent 2-30 times), and the admin
showed only the referrals whose owner opened Yubi's pages (100). Yubi works on every lead (it calls them) and reports by webhook, so every
person sent counts. This replaces "Yubi counts only customers who went to Yubi" and "no offers is never called rejected" above.
- **Sent once.** `ensureReferral` (`lib/yubiReferral.ts`) reuses the person's existing accepted referral (`existingReferralFor`) instead of
  creating one per application. On a tap ("Get more offers"), if Yubi refuses a token for the reused referral, ONE fresh referral is made
  (`{ fresh: true, onTap: true }`). `referralOf` finds the referral that stands for an application (its own, else the person's).
- **One record per person** (`lib/yubiPeople.ts` pure + tested, `yubiPeopleDb.ts`): nothing is merged or deleted (each old referral id still
  receives its webhooks). A person is READ as their primary referral (`pickPrimary`, **latest wins**): a referral that reached a lender application or beyond always speaks, furthest first; otherwise the newest referral Yubi has answered (an old offer does not outrank today's "lead rejected").
  `AT_YUBI` = a referral Yubi really holds (has Yubi's id, or was opened).
- **Overall customer status = best answer across Aurix and Yubi** (`customerStatus.ts`; Revasure is not part of it yet). Every referral of
  the person is read, opened or not. Aurix no offers + Yubi offer = `offers_ready` ("Yubi offer"); Aurix no offers + Yubi lead rejected / no
  offers = NEW status **`rejected`** ("Rejected": every lender we asked said no); Aurix no offers + Yubi only took the lead or has not
  answered = still "No offers found". `peopleMetrics`: `rejected` = `lender_rejected` + `rejected`; `rejected` is in `checked`, never in
  `gotOffers` / `appliedLender`. Live prod, 7 Dec (latest wins): Rejected 16 → 1,180, No offers 3,090 → 1,904, Got offers 438 → 466; checked unchanged (3,536).
  `loadCustomerStatuses(…, { yubi: false })` is still the Aurix side alone (the lender chart's Aurix column).
- **Admin:** Applications → Yubi lists every person Yubi holds, one row each (3,511: 79 opened, 3,432 background), with a switch
  All / Opened Yubi / Sent in background (`?opened=1|0`); `GET /api/admin/yubi`, `/applications/summary` (`opened`, `background`, `everyone`)
  and the CSV export are people-based and filtered in memory (`buildYubiWhere` is gone). The customer page shows the person's primary referral
  (opened or background) and says how many times they were sent. Dashboard lender chart Yubi column = `loadYubiPeople`.
  The customer's own My Loans list (`applications.routes.ts`) still shows only referrals they opened.
- **Background status check** (`lib/yubiBackground.ts`, job `yubi-background` every minute): asks Yubi's Get Status for referrals that were
  accepted, never opened and not finished (`YUBI_FINISHED_CODES`: disbursed, application rejected, no offers, lead rejected), at most
  `yubi.backgroundPerMinute` (20, the maximum) a minute, 2.5 s apart, each re-asked after `yubi.backgroundEveryHours` (24) and dropped after
  `yubi.backgroundMaxAgeDays` (45). Switch `yubi.backgroundCheckEnabled` (Admin → Timings → Tracking, **off**). Every referral is stamped when
  asked, so a run can stop anywhere. By hand: `cd server && npm run yubi:refresh` (20 once), `-- --limit=5`, `-- --all` (20 a minute until
  none are left; 4,489 were due on 7 Dec). Opened referrals are still polled by `statusPoller.ts`. Local has no Yubi keys: run it on prod.
- Tests: `server/src/lib/{yubiPeople,customerStatus,peopleMetrics,yubiReferral,listFilters}.test.ts`. Not yet seen in a browser.

## One date filter for the whole admin (2026-12-07)

`admin/src/components/dateRange/DateRangeFilter.tsx` (rules `admin/src/lib/dateRange.ts`, tested) is the ONLY date filter: one button, quick
choices, two calendars side by side, each with its own arrows, month list and year list. First click = start day, second click = end day and
`onChange` fires at once (no Apply button); a quick choice fires in one click. Days are India days (`YYYY-MM-DD`); each page keeps its own
period keys as `presets` and turns the value into its API params exactly as before. Used by Customers, Users, Alerts, App Downloads, Meta
costs, the Dashboard's Daily activity graph and the Applications lists (which gained quick choices). Do not add `<input type="date">` pairs
or period chips to a page: use this component. A range always has both days; future days and years before 2024 cannot be picked.
The customer page's top-right card shows Status / Aurix / Yubi; the Aurix cell comes from `aurixStatus` on `GET /api/admin/customers/:id`
(the Aurix side alone, sent only when the person went to one of its lenders). Applications tabs use a status drop-down, not chips.

## No new application unless something changed (owner, 2026-12-09)

The website's step 2 (and the app's Basic details in a new session) created a new `LoanApplication` on EVERY submit. `POST /api/applications`
now hands back the person's latest application (200, `reused: true`) when nothing the lender sees changed (`shouldReuseApplication` in
`lib/offersReuse.ts`, tested: every sent application field equal AND, if offers were fetched, the full fingerprint incl. profile + PAN equal);
anything changed = a new one (201). A paid-out loan's application is never reused. `PATCH /:id` no longer sends an application that already
holds the same PAN back to `pan_pending`. Known limit: in the app, income is entered after the application exists, so a change there updates it in place.
Prod clean-up done on 2026-12-09 (owner's go-ahead): 1,367 repeat applications from 898 people deleted (7,417 → 6,050), one kept per group
(furthest status; any with a lender application, applied offer, loan, handoff or opened Yubi page kept), their Yubi referrals / Revasure leads
moved to the kept application, 0 orphans. Backup + copies of every changed row + the script: `~/SwiftLoan-backups/2026-12-09-duplicate-applications/`
on the owner's Mac.
- **Applications page lender cards (owner, 2026-12-09): plain words, lines add up to the card's number.** `cardParts` in `admin/src/app/(dash)/loans/page.tsx`:
  the same words for every lender (approved, applied, offers, in progress / waiting, rejected, failed; a 0 line is hidden). Aurix: applied = in review,
  offers = offers ready + tapped Apply, in progress = filling details, rejected = no offers + rejected by lender. Yubi: waiting = lead taken + no update yet;
  "opened Yubi" left the card (the list's switch still has it). Revasure: accepted / waiting / rejected (not eligible, low income, already registered) / failed.
- **Meta ads page rebuilt (owner, 2026-12-09): Meta's numbers only, clear sections, few words.** `admin/src/app/(dash)/costs/meta/page.tsx`:
  Spend (spent, with GST, today, yesterday) · From ad to Apply (views, reached, clicks, store visits, installs, app opens, sign-ups, offers viewed,
  Apply taps, each with "₹x each") · Day by day · Campaigns · Who saw the ads · Social. Every Meta result comes from `/costs/meta/overview` → `results`
  (`META_RESULTS` / `metaResults` in `server/src/lib/metaAds.ts`, one key per result, first matching action type wins, tested). Removed from the page:
  cost per new customer, "our" install counts and the two-counts / tally / time-zone checks, the glossary and the long notes. Those APIs are unchanged.

## Admin Analytics: lead quality for the marketing team (2026-12-09)

Sidebar **Analytics** (`admin/src/app/(dash)/analytics`, API `GET /api/admin/analytics/lead-quality?from=&to=`, India days, none = all time).
Answers "why do the people from your campaigns get no offers": verified customers who JOINED in the period, counted once, by credit score
(Digitap `User.creditScore`), monthly income, job, age and top states, each with applied / got offer / offer rate, plus the main reason
each no-offer person got none (first match: already registered → score below 650 → income below ₹25,000 → student/retired/other →
no score → other lender rules). Meta's costs are on the Meta ads page, not here (owner removed them). Rules `server/src/lib/leadQuality.ts`
(pure, tested; outcome follows `METRIC_STATUSES`), reads `leadQualityDb.ts`. Only bands and counts leave the server, never a person's score.
"Download report" = CSV built in the browser. Not possible yet: per-campaign numbers (an install is not tied to the person who signs in).
Income bands assume Digitap's `income_range` is MONTHLY (still to confirm with Digitap).
- **Dashboard Meta strip = one panel, Meta's numbers only (owner, 2026-12-09)** (`components/costs/MetaAdsStrip.tsx`, "Open Meta ads →"): Spent (with GST under it),
  then Installs → Sign-ups → Apply taps (each "₹x each" = spend ÷ Meta's count, all time; the % between = share that reached the next step), then Today.
  Matches the Meta ads page on "All time" number for number (checked 2026-12-09). `/costs/meta/dashboard` now also returns `results` (all-time
  `metaResults`), `gstPercent` and `allTimeWithGst`. The "we recorded" (our count) line is no longer shown there.
- **Dashboard "Overall outcome" pie = the header cards (owner, 2026-12-09).** `overallFromPeople` (`lib/dashboardGraphs.ts`) now uses `CARD_GROUPS`:
  Offer received / In progress / Disbursed / Rejected, people once each, total = the Applied card (3,744 on the 9 Dec copy; was 3 slices "got offers / no
  offers / rejected" over 3,736 "decided", which used "Rejected" for a different number than the card). Each slice's lender split = Aurix when the Aurix
  side alone gives the same status, else Yubi (Yubi answered after Aurix).

## Deleted-account backup (owner, 2026-12-10)

Every account deletion now saves a sealed copy FIRST, in the same transaction: the app/website `DELETE /api/users/me` and the admin
erasure `DELETE /api/admin/customers/:id` (`eraseCustomer`). If the copy cannot be saved, nothing is deleted. Owner's decisions:
**super admins only**, and copies are **kept permanently** (no expiry, "for testing for now, will change later").
- **Table `DeletedAccount`** (migration `20261210120000_deleted_account_backup`, additive + idempotent; **deploy with the code**: the
  delete routes write it). Clear columns for the list: name, phone, last 4, source (`app | website | admin`), who (admin email), reason,
  **status at deletion** (`statusKey/Label/Detail`, the Customers rule `loadCustomerStatuses`), **where they left off** (`leftOffKey/Label/At/Reason`,
  the drop-off rule `deriveDropoff`; reason = why no offers), **latest application** (ref, amount, status), had application / loan / unpaid loan,
  counts. Reading status/left-off never blocks a delete (left blank on error). The full copy is in `dataEnc`, AES-GCM with `PII_ENCRYPTION_KEY`,
  omitted from every query by default (`lib/prisma.ts`).
- **What the copy holds** (`lib/deletedAccountsDb.ts prepareDeletionBackup`): profile with the PAN decrypted, Digitap prefill, applications
  + offers + lender applications (with the lender note), loans + repayments, KYC, consents, tickets + messages, Yubi/Revasure, CRM customer +
  journey events, calls, conversation summaries, WhatsApp/SMS/email logs, outbound requests, leads, reminders, drop-off and "you applied" runs,
  onboarding steps, the newest 500 tracking sessions and 2,000 activity events. Login secrets are stripped (`stripSecrets`).
  `prepareDeletionBackup` returns `{ create }` (wrapped: an awaited Prisma query runs at once, outside the transaction).
- **Admin:** sidebar **Deleted accounts** (`admin/src/app/(dash)/deleted-accounts`, super admins only). API `/api/admin/deleted-accounts`
  (`modules/adminDeletedAccounts.routes.ts`, every route `CAN_ADMINISTER`): list (search name / full number / last 4, date, source) and `GET /:id`.
  **Owner (2026-12-10): everything is shown except the PAN, which is ALWAYS masked** (`maskSnapshot`: PAN fields at any depth + any PAN-shaped
  text, last 4 kept). There is no way to unmask it in the admin. Every view is in the Admin Audit Log. Read-only: no restore, no delete.
  The detail page shows status / left-off / latest application, an Applications table (reason, offers, lenders), the profile and every saved part.
  Design (2026-12-10): own styles in `deleted-accounts/deleted.css` (`da-` prefix), journey bar/stepper `components/deletedAccounts/Journey.tsx`
  (rule `journeyStage`), role read after mount with `useAdminRole()` (`components/SuperAdminOnly.tsx`; reading localStorage while rendering
  caused a hydration error).
- **Sidebar icons:** one SVG line-icon set, `admin/src/components/Icon.tsx` (`<Icon name=… />`); every `NAV` item names one (`IconName`).
  It replaced text symbols and emoji that rendered at different sizes per OS. Add an icon there, never a glyph in `Shell.tsx`.
- **No self-deletion once money is involved (owner, 2026-12-10).** `DELETE /api/users/me` answers **423** (`code: deletion_blocked`, plain
  `error` sentence) when `deletionBlock` (`lib/accountDeletion.ts`, tested) finds: a lender application `disbursed` or a Yubi referral at
  DISBURSED (`disbursed`); a `Loan` not `closed` (`loan`); a lender application `approved` or a Yubi referral at sanction / signing /
  agreement signed / ready for disbursement (`agreement`). Nothing is deleted or copied. `GET /api/users/me/deletion-check` lets a client ask
  first: the website's Delete card shows "You can't delete your account right now" instead of the form. The app shows the server's sentence
  (English, works on installed builds) or `deleteBlockedLoan` (Hindi/Telugu, new build). **Admin erasure is NOT blocked** (owner's decision,
  2026-12-10: an admin can still erase these customers from the Customers page; the backup copy is still saved first).
- Not covered: accounts deleted before this shipped. The customer-facing "permanently deleted" wording and the privacy policy are NOT updated
  yet; set a retention period or change the wording before a real launch (DPDP erasure).
- Tests: `server/src/lib/deletedAccounts.test.ts`, `admin/src/lib/deletedAccounts.test.ts`, and `cd server && bash scripts/journey/run-deleted-account.sh`
  (41 checks, throwaway DB: app/website/admin delete, status + left-off saved, contents, PAN-only masking, super-admin gate, search, audit,
  "no copy = no delete"). Local look: `bash scripts/journey/run-deleted-account-ui.sh db|seed|drop` (throwaway DB, sample people deleted via the real routes).

## Admin Audit Log: important actions only, with IP and exact time (owner, 2026-12-10)

Admin → **Audit Log** (`admin/src/app/(dash)/audit`, super admins only; API `GET /api/admin/ops/audit` with `kind`, `from`, `to`, `search`
(admin email / IP / words / id), `adminEmail`; returns `kinds` counts and `admins`). One row per IMPORTANT action: who, exact India time to the
second, the machine's IP, device, what was done in words, and whether it worked.
- **What is recorded (`server/src/lib/auditKinds.ts`, pure, tested):** `auditKindOf(method, action, path)` → `added | edited | deleted | sent |
  exported`, or null = not recorded (every GET, token refresh, previews, re-syncs, parse, search …). DELETE = deleted; PUT/PATCH = edited; POST by
  its verb (create/add/upload → added; remove/cancel/revoke/erase → deleted; send/reply/resend/test → sent; anything else, e.g. start/pause → edited).
  `auditSummary` writes the one line ("Edited test number · Renamed check"). Every admin write goes through `auditAdmin` → `writeAuditLog`
  (`lib/adminSecurity.ts`), which skips non-important ones. Sign-in, failed sign-in (also for an unknown email), sign-out, password change/reset and
  2FA on/off are written by `adminAuth.routes.ts` with `writeAuditEvent` (kinds `signin` / `security`). Opening a deleted account is `viewed`;
  CSV exports are `exported` (`lib/exportAudit.ts`). Newly covered: Pre-Qualifying Offers add/edit/delete, Send Notification (admin only, not API-key calls).
- **IP:** `clientIp(req.ip)` — Express resolves it through `trust proxy` (app.ts trusts ONE proxy). It used to read `X-Forwarded-For` directly,
  which a caller can fake. If prod ever sits behind two proxies (e.g. a CDN + nginx), raise `trust proxy` or every IP will be the proxy's.
  `::1` is shown as `127.0.0.1` (a local run). Passwords, tokens and codes are removed from the stored body (`redactBody`).
- **Table:** `AdminAuditLog.kind` + `summary` (migration `20261210130000_admin_audit_kind`, additive + idempotent; it also sorts existing rows into
  kinds and gives them a summary; rows that were never important keep `kind` NULL and are not listed). Deploy with the code.
- Tests: `server/src/lib/auditKinds.test.ts`, `exportAudit.test.ts`, `admin/src/lib/auditLog.test.ts`. Checked in a browser on the local throwaway
  setup (failed + real sign-in, add / edit / delete test number, customer erase; the token refresh was correctly not recorded).

## Issue sheet fixes (2026-12-10)

- **SL-113** Customers search (list + CSV export) also matches the linked account's full/first/last name and email, several words each
  matching a name, and a number typed in any form (`customerSearchWhere`, `server/src/lib/listFilters.ts`).
- **SL-116** Every admin CSV writes dates in India time `YYYY-MM-DD HH:MM:SS` (`istDateTime` in `server/src/lib/csv.ts`); it used to write UTC.
- **SL-118** Dashboard "Overall outcome" pie has no floating hover box: hovering a slice or row shows its numbers in the centre (`OutcomePie.tsx`).
- **SL-115** Daily activity's Got offers / No offers boxes say the base of the % ("x% of N checked").
- **SL-20** Website login's "Terms of Service" now opens the public `/terms` page (new; same text as `/account/terms`, `content/terms.ts`); both legal links open in a new tab.
- **SL-22** Website account greeting leaves the name out when there is none ("Welcome back 👋"), never "there"; names in capitals are shown normally.
- **SL-9** App Compare: the last two English lines are in en/hi/te (`cmpPickNote`, `cmpMarketNote`).
- **SL-19** App login number step: a back arrow (and Android Back) ONLY when login was opened from inside the app (`utils/loginBack.ts`);
  the first-launch login still has none.
- **SL-27** Voice: Step 2 (`basic`) is confirm-gated like About You was: the first `continue_next` returns `confirm_before_continue` until the
  user confirms a read-back (`src/voice/tools.ts`); prompt updated locally (`prompts/ello-inapp-copilot-prompt.md`, paste into Ello by hand).
- Not code: SL-21 (set `YUBI_RETURN_URL=https://dev.swiftloan.ai/partner/return` on the dev server), SL-29 / SL-98 (Ello side),
  SL-112 / SL-117 (by design), SL-16 / SL-18 / SL-97 (need a live test).
- **Offer received card = everyone who got an offer (owner, 2026-12-11).** The card shows `cards.gotOffer` = offerReceived + inProgress + disbursed
  (`peopleMetrics.ts`), foot "x% of applied · N yet to apply"; In progress and Disbursed say "of N with offers" (they are parts of it). Offer received +
  Rejected = Applied. The four exclusive `CARD_GROUPS` are unchanged and still drive the Overall outcome pie (`PeopleCards.tsx`).

---

## Revasure offers shown as our own offers (built 2026-12-11/12; STAGING ONLY, not committed/deployed when written)

Revasure's Create Lead (`POST <base>/api/inbound/leads`, new field list of the Dec 2026 sheet) answers with `lead_id` + `offer_url`,
a page of **AryseFin** (Revasure's ONDC buyer app), which talks to the ONDC lenders. Chain: SwiftLoan → Revasure → AryseFin → lenders.
- **Lead:** `server/src/lib/revasureLead.ts` (`buildRevasureBody`: `mobilenumber`, `nameAsPerPan`, `pan`, `dob`, `gender` 1/2/3,
  `employmentType` 1/2/3, `paymentType` "0/1/2", `residentialPincode`, `consentIp`…; father's / spouse's name are NOT collected and go
  as "Not Provided", work pincode = home pincode). 409 = not eligible; **422 `result: rejected` = provider declined** (staging: monthly
  income ≥ 2,00,000) → both stored `ineligible`. Staging accepts only pincode **411014** and remembers a rejected mobile for 30 days.
- **Offers:** `lib/revasureOfferSearch.ts` runs after prequalify answered. Nothing asks the lenders until the `offer_url` page is
  opened, so the server opens it in a headless Chrome (`playwright-core`, an INSTALLED Chrome: `REVASURE_BROWSER_PATH`, default the
  Mac's Chrome, `none` = no browser; trackers blocked) and polls `POST <REVASURE_OFFERS_API>/getFirstPageData` (form `mobileNumber`).
  `lib/revasureOffers.ts` (pure) turns the `on_select` messages into offers; they are saved as `Offer` rows (`offerType =
  revasure_ondc`, partner "Revasure" which is inactive, `rawOffer` = the parsed offer + `approvedAmount`, `needsAmount`, `stepHeading`).
  **Rows are updated in place, one per lender** (ids must stay stable: the app holds them), and prequalify's own "replace offers" step
  never touches them. Search state is in memory (`revasureOffers.state` on prequalify / `GET /applications/:id` / `…/offers`; read
  BEFORE the offers in those routes). Revasure offers are listed first (`revasureFirst`).
- **Amount step** (`lib/revasureAmount.ts`, `GET|POST /applications/:id/offers/:offerId/revasure-amount`): a lender whose step is
  "Set Loan Amount" (Chinmay) gets our own screen (`src/screens/revasureamount.tsx`); the server posts the amount to the lender's
  form and calls AryseFin `/select` (needs `ARYSEFIN_BASIC_AUTH`, copied from their page: staging only, ask AryseFin for real APIs
  before production). mPokket / TrueFund get their amount from AryseFin's page itself; Bajaj is an "offline journey" whose Next is
  broken on their side.
- **Lender screen** (`src/screens/lenderweb.tsx`, Revasure links only = path `/ondc/loanapprovefetch`): SwiftLoan bar + teal frame;
  AryseFin's page runs UNDERNEATH (it must stay live: the KYC result reaches only the open page) and its offer summary is covered by
  our "Review your offer" (`components/RevasureOfferReview.tsx`); Continue presses their Next. Their `window.open` steps (KYC,
  agreement) open on an in-app "Secure step" screen that closes itself when their page moves on or the lender says "close the window".
  Plain-http staging pages open in-app only in an Android DEBUG build (`android/app/src/debug/res/xml/network_security_config.xml`).
- Website: same offers and searching card; lender page in a phone-width frame with a "KYC opens in a new tab" note.
- Tests: `server/src/lib/revasure*.test.ts`, `cd server && bash scripts/journey/run-revasure-offers.sh` (55 checks, throwaway DB,
  fake Revasure / AryseFin / lender servers), app `__tests__/{lenderFrame,revasureSearch,revasureSearchCard,offerUpdatingLoader}.test.ts`.
- Local test: `server/.env` has `REVASURE_ENABLED=true`, the staging token and `ARYSEFIN_BASIC_AUTH`; `src/config/build.ts`
  `DEV_API_BASE` points at localhost (set back to `''`, never commit); debug app installs as `ai.swiftloan.app.dev`
  (`-PappIdSuffix=.dev`, build with `google-services.json` moved aside).

---

## Review profile for a test number (app store review, 2026-12-14)

Admin → **Test numbers** has two more settings per number (table `TestLoginNumber`, migration `20261214120000_test_number_review_profile`,
additive + idempotent; apply with `prisma migrate deploy`, with the code):
- **Sample data only** (`sandbox`): the number behaves exactly like the env reviewer number (`isReviewPhone`): sample PAN answer, three
  "Sample Lender" offers, no lender / bureau / PAN-provider call, no follow-up messages or calls. Off (the default) = the real flow, as before.
- **Review profile** (`profileEnc`, AES-GCM, omitted from every query by default; the list shows `profileName` + `profileMaskedPan` only):
  a PAN and personal details, either **copied from an existing customer by mobile number** (PAN read and re-encrypted on the server; account
  values win over looked-up ones) or **typed**. Never kept: email, alternate number, credit score.
- At every sign-in of that number (`applyReviewProfileAtLogin`, in `verifyOtpAndLogin`) the profile becomes the account's details on file
  (`MobilePrefill.provider = 'review_profile'`) and fills the empty profile columns. So Apply skips the PAN step and opens Basic details with
  the PAN masked: the existing "details on file" path, no app change. No lookup by mobile number is made for such a number, and a review
  profile is usable even with `prefill.digitapEnabled` off (a provider's own answers still obey that switch).
- Rules: `server/src/lib/reviewProfile.ts` (pure, tested). DB side + 30 s in-memory list for the synchronous checks: `lib/reviewNumbers.ts`
  (`setReviewNumbers` in `reviewLogin.ts`; refreshed on every admin save). API: `PATCH /api/admin/test-numbers/:id {sandbox}`,
  `PUT|DELETE /api/admin/test-numbers/:id/profile` (super admins). `pan` is now redacted in the Admin Audit Log body.
- Tests: `lib/reviewProfile.test.ts`, `cd server && bash scripts/journey/run-review-profile.sh` (30 checks, throwaway DB, fake lookup server).
  Not yet seen in a browser: the changed Test numbers page.

---

## Test numbers: keep the first real offers, or copy a customer's (2026-12-15)

Third per-number setting in Admin → **Test numbers** (`TestLoginNumber.keepOffers`, migration `20261215120000_test_number_kept_offers`,
additive + idempotent; apply with `prisma migrate deploy`, with the code). For a review / demo number that must show REAL offers
without a new credit enquiry on every check. Rules + DB side: `server/src/lib/keptOffers.ts`.
- **Keep first real offers** on: the first eligibility check asks the lender; its answer is saved on the test-number row
  (`savedOffers` JSON, omitted from queries by default; `savedOffersCount`, `savedOffersAt`). Every later check for that number
  shows the saved offers: no Aurix call, no Yubi pre-warm, no Revasure lead, and the ordinary offers-reuse rule is skipped. The
  reply waits `KEPT_OFFERS_DELAY_MS` (3 s) so the app's "finding offers" step is seen. Saved on the number, not the account, so
  clearing the account keeps them. **Forget** (`DELETE /api/admin/test-numbers/:id/offers`) makes the next check ask again.
- Apply on a kept offer is the normal apply step (the saved offer carries the lender's own link + a fresh Aurix token). A lender
  link expires (offers are "valid for 24 hours"): Forget and re-check if a review runs longer.
- **Copy from a customer** (`POST …/:id/offers/copy {fromPhone}`): for a number the lender will not make offers to (e.g.
  "already registered"). Copies the offers of that customer's latest application with real offers (never sample or Revasure
  ones) and switches keep-offers on. The lender link, offer code and lender id are REMOVED (`offerRowToKept`), because they
  belong to the customer: the test number sees real lender names / amounts / rates and Apply stays inside the app.
- "Sample data only" wins over this switch; an inactive number and every ordinary customer are untouched.
- Tests: `lib/keptOffers.test.ts`, `cd server && bash scripts/journey/run-kept-offers.sh` (27 checks, throwaway DB, mock lender).

---

## Support tickets in the app (2026-12-22)

Profile's **Consent & Privacy** card is gone (owner, 2026-12-22). In its place is a **Help & Support** card with *Raise a ticket* and
*My tickets*, both opening the new screen `tickets` (`src/screens/tickets.tsx`; registered in `screens/index.ts`, `PREV` → `profile`,
`SCREEN_INFO`, aliases "my tickets" / "raise a ticket"). `state.ticketsStart` (`list | new`) says which view the screen opens on.
Help → **Past tickets** opens the same screen (it used to show "coming soon"). This is the app half of "phase 3" of the support plan.
- One screen, three views kept in local state: the list (status pill + our latest reply), the raise form (topic chips, subject, description
  of at least 10 characters, optional email pre-filled from the profile) and the conversation (the customer's opening message, our replies,
  a box to answer; writing on a resolved ticket reopens it).
- Same server endpoints as the website's `/account/support`, no server change: `api.raiseTicket`, `listTickets`, `getTicket`,
  `addTicketMessage` in `src/api/client.ts`. The two writes wait up to 30 s (`TICKET_WRITE_TIMEOUT_MS`): on a slow database the ticket was
  saved after 16 s while the app had given up at 12 s and showed an error, inviting a duplicate.
- Topics are the server's `TICKET_CATEGORIES`, shown translated (`tkCat*`); all text is in en / hi / te (`tk*` keys, wording taken from
  the website's `account-support.ts`). Status colours: Open amber, In progress blue, Resolved green.
- The **Request Data Export** button went with the card: a data request is now a ticket under "Privacy & data". The Privacy Policy and
  Grievance & Consent Withdrawal links are still in the list under the card. `api.createTicket` and the old `consent*` / `tExport*`
  strings are unused but kept.
- `Field`'s `style` goes to its text box, not the label: wrap a `Field` in a `View` for spacing (as this screen does).
- Tests: `__tests__/tickets.test.tsx` (list, empty state, form rules, reply). Walked through on the Android emulator against a local
  server and mail catcher (raise → team alert with CC → admin reply → customer answer → resolve → reopen). First shipped in Android
  1.1.14 code 51; iOS needs a new build.

## The ticket email's link opens the app (2026-12-22; needs the website deployed + a new app build)

Every customer ticket email ("we got it", reply, resolved) links to **that ticket**: `https://swiftloan.ai/account/support?ticket=<ticket id>`
(`supportPageUrl(t.id)` in `server/src/lib/supportCustomerMail.ts`). It is one ordinary web address; the phone decides where it opens:
- **App installed:** the app opens on that ticket's conversation (Android App Links, iOS Universal Links). **No app, or a computer:** the
  website's Support page opens with that ticket expanded (`website-next/src/lib/ticketLink.ts`, `linkedTicketId`). A signed-out website
  visitor is sent to the login and brought back to the ticket after the code (`rememberTicketLink` in `accountContext.tsx`, `takeTicketReturn`
  in `apply/verify`); before this the login dropped them on `/account`.
- **App side:** `webLinkToAppLink` (`src/analytics/upshotLinks.ts`) turns the web address into `swiftloan://tickets?ticket=<id>`, which goes
  through the same rules as every app link (`tickets` is now a linkable screen, login required; `resolveLinkTarget` returns `ticketId`).
  `store.ts` puts it in `state.ticketsOpenId`; `tickets.tsx` opens that ticket and clears it. Signed out, or the app still starting: it waits in
  `pendingLink` and opens after login. A ticket that is not on the signed-in account (404) shows the person's own list with a note
  (`tkLinkNotFound`), not an error. The app claims ONLY `/account/support` on `swiftloan.ai` / `www.swiftloan.ai`; every other page stays in the browser.
- **Android:** `autoVerify` intent filter in `AndroidManifest.xml`. Android opens the app only when
  `https://swiftloan.ai/.well-known/assetlinks.json` (`website-next/public/.well-known/assetlinks.json`) lists the key the installed app is
  signed with. It lists two: `63:59:…` (there since Aug 2026; **not checked against Play Console → App integrity → App signing key**) and
  `16:62:…` (our upload key: the APKs we hand to the team). A Play install is signed by Google's key: if that is not `63:59:…`, add it, or the
  link keeps opening the website for Play installs. Check on a phone: `adb shell pm get-app-links ai.swiftloan.app` must say `verified`.
- **iPhone:** `com.apple.developer.associated-domains` in `SwiftLoan.entitlements`, the file `website-next/public/.well-known/apple-app-site-association`
  (team `ACHVM26TBY`, served as JSON by a header in `next.config.js`), and `SceneDelegate` in `AppDelegate.swift` forwards the web link to
  React Native (cold start and while running). **The App ID needs the Associated Domains capability in the Apple developer account** or the
  release archive will not sign. Not testable on a simulator: Apple reads the file from the live website.
- Order: deploy the website (both files) first, then ship the app build; an app with no live file just opens the website, as before.
- Tests: `__tests__/{ticketLink,tickets,upshotLinks}.test.ts(x)`, `server/src/lib/supportCustomerMail.test.ts`,
  `website-next/src/lib/ticketLink.test.ts`. Tried on the Android emulator (link approved by hand with `pm set-app-links`, since the debug app's
  key is not in the website's file) with the app open, closed, and on another account's ticket; on the iPhone simulator only through
  `swiftloan://tickets?ticket=…` (same code path).

## Voice agent: what it can reach in the app (2026-12-24)

- **Buttons drawn inside a component** (ticket rows, Help's "Call Us") are reachable through `src/voice/renderedTargets.ts`: the app-wide
  `Pressable` registers each labelled button drawn inside a `<Screen>`. **The confirmation sheet must stay outside `<Screen>`**: the agent must never
  be able to press "Allow" / "Delete" itself (`__tests__/agentReach.test.tsx`). Log out / delete return `waiting_for_user_to_confirm`.
- **Android freezes JS timers while another app is in front** (dialler, mail, browser), so every agent action hung for 10 s after "Call Us".
  `src/voice/foreground.ts` answers at once (`app_left_foreground`, `app_not_in_front`). iOS is untouched.
- `findTarget` accepts the app's own field names ("company name", "pincode") only when ONE control fits; an option under several questions ("Other")
  returns `which_group` instead of tapping the first.
- **Never add or remove `transform` on an `Animated.View`** (`cond && { transform }`): React Native 0.86 closes the Android debug app. Keep it present
  with a neutral value (Compare closed about 3.6 s after opening because of this).
- Testing a live call: do not inject code through the debugger during a call; it crashed the JS engine twice, the same steps without it were fine.
- **Waiting for a pop-up** (`confirmOrHandBack`, `tools.ts`): Skip and logout answer Ruby after 1.5 s with `waiting_for_user_to_confirm` and the button to tap; a later tap still does the action. Waiting for the tap made Ello time out and Ruby said "the app didn't respond".
- **No offers:** while the app moves on to more lenders Ruby gets `offersFallback` / `explore_lenders`, not the refusal text (`finding.tsx`, `fare.tsx`); with the reason still showing she gets `offers_next_step`. Never send her "not eligible" alone.
- **A call Ello refuses** (`error-occurred` before an answer, "Session not found") ends the call and shows the "couldn't start" message (`WebRTCAgent`); before, the button stayed on "Listening…".
- Conversation test and results: `docs/VOICE_AGENT_CONVERSATION_TEST_2026-12-24.md`.
- **Guards in the app, not only the prompt** (`tools.ts`, `agent.ts`): a support ticket's first Submit returns `confirm_before_continue` until it is read back; `calculate_emi` gives the exact EMI (she guessed before); Proceed on the apply pop-up returns `application_status: NOT_SUBMITTED`; every tool result carries `reply_in` (the language to answer in, not on the language tools); `page_context.login_state` says a customer is signed in. `calculator_result` is published by `EmiCalculator`.
- **A read-back needs a real answer** (`READ_BACK_MS`, `tools.ts`): the model fires `continue_next` two or three times at once, and the second copy used to pass as the customer's yes (the application was sent). Continue / Submit counts only when CALLED 6 s to 3 min after the read-back was asked for; a Continue called on an earlier page returns `already_advanced`; leaving the form forgets the read-back.
- **`fetchUserContext` is an allowlist** (`src/api/client.ts`): a new `/context/me` field must be added there or it never reaches the app or the agent (`prefill` was missing, so `details_on_record` never worked until 2026-12-24).
- **WebRTC: nothing is sent before the call exists** (`callReady` in `agent.ts` / `WebRTCAgent.ts`): a screen update sent before the answer got "No active call…" and ended a quick redial.
- Going to `basicpan` from anywhere but step 2 / 3 clears a leftover masked PAN (`store.ts` `go`), so the PAN step skips itself again.

## Automatic "stuck" pushes have an age limit (2026-12-24)

Two jobs queue Upshot pushes for stuck people: `stage-stall` (`stageStallDetector`, every 2 hours per person) and the stall rules (`evaluateRule`,
when a rule has no direct WhatsApp / SMS / call). Neither had an age limit, so everyone who ever stopped was nudged for ever, five rows a time, even
with Upshot off: millions of rows, and the dev database became too slow to accept logins (deploys failed with P1001).
- `limits.stallPushMaxAgeHours` (24, Admin → Timings → Per-person limits): only people who got stuck within it, for both jobs.
- Upshot off or not fully configured (`upshotCanSend()`): these jobs write nothing at all. Direct WhatsApp, SMS and calls are unaffected.
- `runDispatchQueue` never sends a row older than the same limit, so an old queue cannot reach customers when Upshot is switched on.
- Test: `cd server && bash scripts/journey/run-stuck-nudge.sh`. The rows written before this are NOT deleted by the code.

---

## Partner credit card offer + card referral programme (built 2026-12-28)

SwiftLoan shows a partner's card (novio FD-backed RuPay credit card, issued by DCB Bank, offered by novio / Credilio) and sends the
person to the PARTNER'S page; we never collect card data. Referral is APP ONLY: a person shares a code / link, the friend installs
the app from it, and the referral is approved ONLY when the friend's card is issued. Owner's rules (2026-12-28): **₹100 per friend
who gets the card, ₹500 paid each time 5 friends get it, it repeats, no yearly limit; switching the programme off stops new friends
only (friends in progress still count, earned rewards are still paid); one person can be switched off by an admin.**
This is NOT the friend-referral feature removed on 2026-11-23 (new tables, new paths); the owner asked for it.
- **Off by default.** Shown only when `card.offerEnabled` is on AND env `CARD_OFFER_URL` (the partner link with our organisation
  code; env-only, never in source) is set. Referral also needs `card.referralEnabled`. `GET /api/config/features` carries
  `cardOffer`, `cardPopup`, `cardPopupEveryDays`, `cardReferral` (absent = off). `CARD_OFFER_CLICK_PARAM` (optional) = the query
  parameter that carries our click ID to the partner; unset until Credilio names one.
- **Settings (Admin → Timings → Tracking, also switched on the Card referrals page):** `card.offerEnabled`, `card.popupEnabled`,
  `card.popupEveryDays` (7), `card.referralEnabled`, `card.payoutsPaused`, `card.rewardPerFriend` (100), `card.friendsPerPayout` (5),
  `card.friendDays` (30: the friend must get the card within), `card.codeEntryDays` (30: how long a new account may enter a code).
  A changed reward applies to friends approved after it; an approved friend keeps the amount they were approved at.
- **Tables** (migration `20261228120000_card_offer_referrals`, additive + idempotent; **deploy with the code**): `CardLead` (one per
  person who tapped Apply; `status` clicked | applied | issued | cancelled | declined), `CardReferralCode`, `CardReferral`
  (joined | applied | approved | expired | not_approved; `refereeId` is SET NULL when the friend deletes their account so the
  referrer keeps the reward), `CardReferralPayout` (requested | checking | paid | rejected), `CardReferralBlock`. All cascade with
  the User and are in the deleted-account copy.
- **Rules: `server/src/lib/cardReferral.ts`** (pure, tested). DB side `cardReferralDb.ts`. **The ONLY place a referral is approved is
  `setCardStatus(userId, 'issued', …)`**, called by an admin's manual change or the partner's status sheet; nothing a customer does
  approves one. A card cancelled later takes back an UNPAID reward (and closes the request it was waiting in, releasing the other
  friends); a paid reward is never taken back. A code is refused for: own code, a second code, mutual referral, an account older than
  `card.codeEntryDays`, someone who already applied / has the card, a switched-off referrer (told only "not valid").
- **Customer API** (`modules/card.routes.ts`, `/api/card`): `GET /offer`, `POST /click` (public; signed in = recorded), `GET
  /referrals/me`, `POST /referrals/code`, `POST /referrals/payouts {upiId}`. Refusals answer `{ success:false, data:{refusal},
  message }`. The share link is `<PUBLIC_BASE_URL>/dl?ref=<code>`: the existing install link, so it goes to the Play Store / App
  Store (**prod needs `ANDROID_STORE_URL` / `IOS_STORE_URL` set to the real listings; the built-in defaults are dummies**). The
  install claim returns `card_referral_code` for a deterministic match only; the app saves it and applies it after login.
- **Admin API** (`modules/adminCard.routes.ts`, `/api/admin/card`): summary, referrals (+ approve / not approve by hand, super admin),
  applications (card status per person; change by hand; `POST /applications/sheet {text, apply}` = the partner's CSV, preview then
  apply), payouts (checking / paid with a bank reference / rejected with a reason; super admin), blocks (switch one person off / on;
  super admin), `people/:userId`. Page **Card referrals** (`admin/src/app/(dash)/card-referrals`, components `cardReferrals/`), and a
  "Card & referrals" tab on the customer page. Payouts are paid BY HAND for now (no payout provider is wired).
- **App:** Home banner (`components/card/CardOfferBanner`, X hides it 24 h) and pop-up (`CardOfferPopup`, once per
  `cardPopupEveryDays`), screens `cardoffer`, `refer`, `referstatus`, `rewards`, Profile rows, strings `cd*` / `rf*` in en / hi / te,
  colours in `src/theme/cardTheme.ts`. Apply opens the partner page in the phone's browser (`Linking.openURL`). **Backgrounds on
  these screens are `react-native-linear-gradient`: a stretched `react-native-svg` gradient (viewBox + `preserveAspectRatio="none"`)
  filled only part of its box on Android.**
- **Website:** `/card` page, top strip + home banner (`components/card/`), account card, copy `src/i18n/card.ts`; Apply carries
  `data-voice-gate="open-card-offer"`. NO referral screens on the website: it points to the app (`/dl?campaign=card_referral`).
  The partner page cannot be framed (`X-Frame-Options: DENY`).
- **Open before go-live:** Credilio must say how card status reaches us (the sheet upload is the only path today) and allow
  referral rewards; their written OK for the card artwork, logos, brand tiles (`assets/card/`, `website-next/public/card/`: novio's
  own low-resolution images) and claims ("750+", "Assured card"); CA / lawyer on tax on rewards (the payout list shows a "Tax check"
  tag past ₹20,000 a year) and on rewards convertible to money; privacy policy + store declarations; Hindi / Telugu review.
- Tests: `server/src/lib/cardReferral.test.ts`, `cd server && bash scripts/journey/run-card-referral.sh` (100 checks, throwaway DB),
  app `__tests__/{cardOffer,refer,referStatus,rewards}.test.tsx` + `cardReferralUtils.test.ts`, website `src/lib/cardOffer*.test.ts`
  + `src/i18n/card.test.ts`, admin `src/lib/cardReferrals.test.ts`. Local walk-through: launch configs `server-card-test` (throwaway
  DB `swiftloan_card_ui`), `admin-card-test`, `website-card-test`.
