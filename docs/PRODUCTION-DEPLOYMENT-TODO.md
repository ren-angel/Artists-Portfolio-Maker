# Production deployment TODO

State on 29 December 2026, after the creator tools (2 December) and business tools phases 0–9 (24–28 December) on `main`. The first version of this list was written on 15 November 2026 after the DDD refactor. Everything below was checked against the repository. Local test results are in [TEST-REPORT.md](TEST-REPORT.md) and in the progress section of [BUSINESS-TOOLS-PLAN.md](BUSINESS-TOOLS-PLAN.md) (last full run 28 December: `pnpm test` 140/140, `test:unit` 94/94, 13 functional E2E specs). Feature coverage is in [FEATURE-STATUS.md](FEATURE-STATUS.md).

**Verdict: not ready for public launch yet.** The application builds on Linux and every local test passes, but no production provider (payments, mail, object storage, DNS/TLS) has ever been exercised. The legal texts, including the new store buyer and seller terms, are unreviewed drafts with placeholders, and there are no backups, monitoring or scheduled jobs. Work through the P0 items, run the staging acceptance (A-9), then launch. Three feature groups stay switched off in production until their own items are done: creative sections (`CREATIVE_TOOLS`, C-5), audience email (`AUDIENCE_EMAIL`, C-7) and store orders (`STORE_ORDERS`, C-8 and D-6).

Priorities: **P0** blocks launch · **P1** do before or within the first weeks of real traffic · **P2** later.
Status values: Implemented · Implemented, unverified · Missing · External configuration required · Optional after launch.
Each item ends with: manual user action? · external credentials? · complexity.

## What changed since 15 November

- **Creator tools** (2 December, migrations 0011–0014): commission requests, series follows and scheduled chapters, the Mail Club, shop listings, folder/ZIP import and content export, password or private-link client access. Guide: [CREATOR-TOOLS.md](CREATOR-TOOLS.md).
- **Business tools** (24–28 December, migrations 0015–0023): fairs and events with reminders and iCal feeds, sales and expenses with metric screenshots, stock, spreadsheet import and export, public business blocks, and a store with manual orders. Plan: [BUSINESS-TOOLS-PLAN.md](BUSINESS-TOOLS-PLAN.md); store and legal: [STORE-PAYMENTS.md](STORE-PAYMENTS.md).
- **New settings:** `AUDIENCE_EMAIL`, `STORE_ORDERS`, `SCHEDULER_INTERVAL_SECONDS`, `PLATFORM_NAME` (see C-4, C-7, C-8, A-7).
- **New jobs:** a minute tick (chapter releases, reminders, store order holds, mail outbox) runs inside the API; the hourly job does more (A-7).
- **More secrets in URLs:** order links, calendar feeds, private client links and one-click unsubscribe links (B-4).
- **More personal data:** commission requesters, followers and Mail Club members, store buyers (F-1).
- **Local stack:** `Dockerfile` and `compose.yaml` now run the whole development stack (PostgreSQL, MinIO, API, web). They are development-only (C-1).

## Recommended setup for launch

A single small stack, close to Brazilian users, with no Kubernetes:

| Piece | Recommendation | Why |
| --- | --- | --- |
| Edge + web + API | One VPS in São Paulo (2 vCPU / 4 GB is enough to start) running **Caddy** → Next.js (port 3000) → Fastify (port 4000, loopback only), supervised by systemd or a production Docker Compose file (still to be written, C-1) | The code already assumes this shape: Caddy on-demand TLS calls `/domains/tls-ask`, Next proxies `/api` to a private Fastify listener. One API process also keeps the in-process minute tick, caches and rate limits simple (E-4). Any VPS provider with a São Paulo region works. |
| PostgreSQL | **Neon** in the region closest to São Paulo that your plan offers, on a paid plan with point-in-time restore; pooled URL for `DATABASE_URL`, direct URL for `DIRECT_DATABASE_URL` | Already used for development/testing; low latency to a São Paulo VPS |
| Object storage | **Cloudflare R2**, one private bucket, scoped API token | The S3 adapter supports R2 (`S3_REGION=auto`); no egress fees. It also holds private files (product files, metric screenshots). |
| Mail | **Resend** with a verified sending domain | Driver already implemented. Carries account mail and everything in the mail outbox: commission requests, reminders, store orders, follows and newsletters. |
| DNS | Cloudflare DNS (needed anyway for R2 and for wildcard-certificate DNS challenges) | |
| Payments | **Asaas** (Pix and card, BRL) | Driver already implemented. Only for platform subscriptions: store buyers pay the artist directly (D-5). |

Costs: the VPS, a small Neon paid plan and R2/Resend free tiers keep the fixed monthly cost low. Check current prices before committing; Asaas charges per transaction. Newsletters and chapter notices can raise the Resend volume past the free tier.

---

## A. Critical blockers

### A-1 · Legal texts reviewed and placeholders filled, P0
- **Status:** Missing. `apps/web/features/legal/legal.ts` states the texts are not legal advice. Without env values they render `[LEGAL ENTITY NAME AND CNPJ]` and `[SUPPORT EMAIL]`. They also still contain `[LIST PROVIDERS AND COUNTRIES]`, `[RETENTION PERIOD]`, `[DEFINE REFUND WINDOW …]`, `[DEFINE POLICY FOR ADULT OR MATURE ARTWORK]` and the `[LEGAL REVIEW: …]` markers in the store texts (with their Portuguese versions).
- **Why:** Terms, privacy (LGPD), refunds (CDC right of withdrawal), copyright/takedown, acceptable-use and the store buyer and seller texts are binding. Users accept them at registration, sellers when they turn on orders and buyers at each checkout (consents and orders record the version).
- **Action:** Have a Brazilian lawyer review every document in `legal.ts`: terms, privacy, refunds, content, acceptable use, copyright, and the new `store-buyer` and `store-seller` documents. All are versioned as drafts (`content`, `store-buyer` and `store-seller` are `2026-12-draft`). Hand over the question list in [STORE-PAYMENTS.md](STORE-PAYMENTS.md) §4 with it. Set `LEGAL_ENTITY_NAME` (legal name + CNPJ) and `SUPPORT_EMAIL`. Bump the document versions in `packages/shared/src/legal.ts` after changes so existing users are asked to re-accept.
- **Where:** `apps/web/features/legal/legal.ts`, `packages/shared/src/legal.ts`, `/legal/*` pages, checkout and order-page summaries.
- **Verify:** `/legal/*` pages show no bracketed markers; registration records the new versions (`consents` table).
- Manual: yes · Credentials: no · Small (code) / external (legal)

### A-2 · Production infrastructure provisioned, P0
- **Status:** External configuration required.
- **Why:** Production config refuses to start without HTTPS `APP_ORIGIN`, S3 storage, Resend mail, the Asaas driver and non-default secrets (`apps/api/src/platform/config.ts`).
- **Action:** Create the VPS, Neon project/branch, R2 bucket and Resend domain from the table above (see C-1 to C-4).
- **Verify:** `pnpm --filter @doodallery/api start` boots with `NODE_ENV=production`; `GET https://app.DOMAIN/api/health` returns `{"ok":true,"billing":"asaas","live":…}`.
- Manual: yes · Credentials: yes · Medium

### A-3 · Production secrets generated and stored, P0
- **Status:** External configuration required.
- **Why:** `INTERNAL_TOKEN` authenticates the web server to the API (custom-domain routing, analytics, the rate-limit exemption for server-rendered reads). It is now also the key for several long-lived values: store order links (`/go/orders/<id>/<key>`), calendar feed addresses, private-link access cookies (7 days) and the anonymous throttle digests. `BILLING_WEBHOOK_TOKEN` authenticates Asaas webhooks. Production rejects the development defaults, and the web server logs an error if `INTERNAL_TOKEN` is missing.
- **Action:** Generate long random values (`openssl rand -base64 36`) for `INTERNAL_TOKEN` (same value on web **and** API) and `BILLING_WEBHOOK_TOKEN`. Choose `INTERNAL_TOKEN` once, before launch: rotating it later breaks every order link already emailed to buyers and every calendar feed artists subscribed to (B-9). Store them, plus `ASAAS_API_KEY`, `RESEND_API_KEY`, S3 keys and database URLs, in the host's secret store or a root-only env file, never in Git. Development credentials in the local `.env` must not be reused.
- **Verify:** Custom-domain resolution and analytics work in staging (both use `/internal/*`); `/api/health` 200.
- Manual: yes · Credentials: yes · Small

### A-4 · Edge: TLS, host validation and client addresses, P0
- **Status:** External configuration required (code ready).
- **Why:** Portfolios live on `handle.DOMAIN` (needs a wildcard certificate) and on artist-owned domains (needs on-demand certificates gated by `/domains/tls-ask`). The API derives client addresses from `X-Forwarded-For` only when `TRUST_PROXY` is set. Without it every visitor shares one rate-limit bucket (10 failed logins anywhere would lock sign-in for everyone) and one public-form throttle bucket per portfolio (commission requests, follows and orders).
- **Action:**
  1. Caddy with a DNS-provider module (e.g. Cloudflare) to obtain `DOMAIN` + `*.DOMAIN` via DNS-01, plus an `on_demand_tls { ask http://127.0.0.1:4000/domains/tls-ask }` catch-all site for custom domains (example in `docs/DEPLOYMENT.md`).
  2. Reverse-proxy everything to Next on `127.0.0.1:3000`; Fastify listens on loopback only (`HOST=127.0.0.1`).
  3. Make Caddy set `X-Forwarded-For` to the client address (Caddy does this by default for untrusted clients) and set `TRUST_PROXY=127.0.0.1,::1` on the API.
  4. Allow request bodies of at least `MAX_UPLOAD_BYTES` (default 12 MiB).
  5. Redact the secret path segments from access logs (B-4).
- **Where:** edge config; `apps/api/src/platform/config.ts` (`TRUST_PROXY`), `apps/web/proxy.ts`.
- **Verify:** `curl -I https://anything.DOMAIN` serves a valid certificate; unknown hosts return 404; a test custom domain gets a certificate only after verification in the studio; from two machines, failing login 11 times on one does not block the other (`tests/security.test.ts` covers the API side).
- Manual: yes · Credentials: DNS API token · Medium

### A-5 · Asaas sandbox journey, then production, P0
- **Status:** Implemented, unverified against Asaas. Mock-provider lifecycle is fully tested (`tests/billing.test.ts`, `tests/browser/billing.spec.ts`).
- **Why:** Real money; renewals, failures and refunds have never run against the provider.
- **Action:** Follow `docs/DEPLOYMENT.md` → Billing: sandbox key, `BILLING_DRIVER=asaas`, `ASAAS_ENV=sandbox`, webhook to `https://app.DOMAIN/api/billing/webhooks/asaas` (sequential, `PAYMENT_*` and `SUBSCRIPTION_*`, same token, no redirects). Run card and Pix: upgrade, renewal, failed card, cancellation, refund, downgrade. Include a downgrade from a paid plan with paid-only data in use (Mail Club, private links, commission sections, more stock items than Free allows) and check what the artist sees. Reconcile in `/admin/billing`. Only then switch to `ASAAS_ENV=production`.
- **Verify:** Each transition appears in the studio billing page and `/admin/billing` with no `sync_error`; duplicate webhook deliveries are ignored.
- Manual: yes · Credentials: Asaas · Medium

### A-6 · Transactional mail delivers, P0
- **Status:** Implemented, unverified. Only the local file driver has run, for account mail and for the outbox.
- **Why:** Publishing requires a verified email and password reset depends on mail. Since December, commission requests, planner reminders, store order emails, follow confirmations, chapter notices and newsletters also go through the mail outbox. Store and commission emails carry a `Reply-To` to the artist's contact, and audience mail carries `List-Unsubscribe` headers.
- **Action:** Verify the sending domain in Resend (SPF, DKIM, DMARC); set `MAIL_DRIVER=resend`, `MAIL_FROM`, `RESEND_API_KEY`. Test Gmail/Outlook delivery. Check that a buyer's reply reaches the artist and that `Reply-To` does not hurt deliverability ([STORE-PAYMENTS.md](STORE-PAYMENTS.md) §3.7). Check that Gmail shows its unsubscribe button on a newsletter. Only after that, set `AUDIENCE_EMAIL=on` (C-7).
- **Where:** `apps/api/src/modules/identity/infrastructure/mailer.ts`, `apps/api/src/platform/mail.ts`, `apps/api/src/modules/notifications/application/outbox.ts`.
- **Verify:** Register in staging, receive the email, verify, publish; reset a password (all sessions end); send a commission request and a store order and receive both sides' emails.
- Manual: yes · Credentials: Resend · Small

### A-7 · Scheduled jobs: hourly maintenance and the minute tick, P0
- **Status:** Hourly job implemented (`pnpm cleanup` → `apps/api/src/jobs/maintenance.ts`), not scheduled. Minute tick implemented (`apps/api/src/jobs/scheduler.ts`). By default it runs inside the API every `SCHEDULER_INTERVAL_SECONDS` (60), so it works whenever the API is up.
- **Why:**
  - **Without the hourly job:** expired upload reservations still count against quotas, deleted images are never removed from R2, and subscriptions never move to grace/expired. Missed webhooks are never retried, custom domains are never re-verified and analytics are never pruned. Abandoned imports (folder/ZIP and spreadsheet) never expire. Store buyer data is never pruned (address 180 days after delivery, name/email/phone anonymized after 5 years), and sent mail (30 days) and old notices are never deleted. Confirmed events never move to "attended".
  - **The minute tick** releases scheduled chapters, sends planner reminders, expires unpaid store orders (which gives their reserved stock back) and delivers the mail outbox. The hourly job also runs it once as a catch-up.
- **Action:** systemd timer or cron running `pnpm cleanup` hourly with the API's environment. Keep the in-process tick for a single API process. If the API ever scales to zero or runs several replicas, set `SCHEDULER_INTERVAL_SECONDS=0` and run `pnpm jobs` every minute from a scheduler instead (overlapping runs are safe). Alert on non-zero exit and on the JSON error lines (`"job":"maintenance"` or `"job":"scheduler"`).
- **Verify:** Run `pnpm cleanup` once manually (verified locally). Check that `garbage` drains, that `provider_events` has no old unprocessed rows and that `mail_outbox` has no rows with `attempts >= 10`. Schedule a chapter a few minutes ahead in staging and watch it publish.
- Manual: yes · Credentials: no · Small

### A-8 · Backups and a restore rehearsal, P0
- **Status:** Missing.
- **Why:** Artwork and portfolios are irreplaceable for artists, and artists now also keep their sales, expenses, stock and order history here. Database rows and R2 objects (including private files) must be restorable to the same point.
- **Action:** Enable Neon point-in-time restore with adequate retention. Check what object versioning or retention R2 offers for your account; independently, schedule a periodic copy (e.g. `rclone sync` with a retention window) to a second bucket or provider. Rehearse: restore DB and objects into an isolated environment, run `pnpm cleanup`, re-sync billing in `/admin/billing`, open a published portfolio, open a metric screenshot and download a product file.
- **Verify:** A dated restore report in `docs/`.
- Manual: yes · Credentials: Neon, R2 · Medium

### A-9 · Staging acceptance run, P0
- **Status:** Missing.
- **Action:** Deploy the exact production configuration to a staging host and walk the five steps in `docs/PHASE2-AUDIT.md` → Staging acceptance: mail; upload/publish/withdraw on R2; the Asaas journey; two platform hosts plus a test custom domain; maintenance and restore. Then, with each flag switched on in staging:
  - a commission request, a follow with double opt-in, a scheduled chapter and its notice, and a Mail Club newsletter with one-click unsubscribe;
  - a private client link and a password-protected gallery;
  - a ZIP import, a spreadsheet import and export, a calendar feed in Google Calendar, and an email reminder;
  - a store order from a phone through confirmation, shipping and refund, plus an LGPD export ([STORE-PAYMENTS.md](STORE-PAYMENTS.md) §3.8).

  Also run `pnpm e2e` against staging with a disposable database. Restart the API before a full E2E run: the signup limit is kept in memory.
- **Verify:** Record results in `docs/CHECKPOINT.md`.
- Manual: yes · Credentials: all · Medium

### A-10 · Fiscal setup for subscription revenue, P0
- **Status:** External configuration required.
- **Why:** Charging Brazilian customers for a SaaS normally requires issuing service invoices (NFS-e) under your company's tax regime. The operator has no CNPJ yet ([STORE-PAYMENTS.md](STORE-PAYMENTS.md) §6.1), which also blocks Asaas production and `LEGAL_ENTITY_NAME`.
- **Action:** Confirm the regime and invoicing obligations with an accountant; Asaas can issue NFS-e automatically once configured. Align `PLAN_PRICES` with taxes and Asaas fees.
- Manual: yes · Credentials: Asaas, city hall/NFS-e · Small–Medium (external)

## B. Security

### B-1 · Trusted proxy and per-client rate limits, P0
- **Status:** Implemented (`TRUST_PROXY`, internal-token exemption); needs configuration (A-4). Public forms (commission requests, follows and Mail Club signups, store orders, private-link unlocks) also have durable per-visitor and per-email throttles in `throttle_hits`. These are keyed by a digest of the address the web server forwards.
- **Why:** Fixes platform-wide lockouts and prevents public SSR reads from exhausting the shared global limit under load.
- **Verify:** `tests/security.test.ts`; in staging, server logs show distinct client IPs.
- Manual: yes · Credentials: no · Small

### B-2 · Edge rate limiting and abuse protection, P1
- **Status:** Missing at the edge. Fastify limits are in memory per process (reset on restart, not shared).
- **Action:** Add per-IP limits in Caddy (rate-limit module) or Cloudflare in front of `/api/auth/*`, `/api/reports`, `/api/support/public`, uploads and the portfolio form endpoints (`/forms/*` and `/go/store/*` on portfolio hosts). If you ever run more than one API process, move `@fastify/rate-limit` to a shared store (Redis).
- Manual: yes · Credentials: no · Small

### B-3 · Password hashing capacity, P1
- **Status:** Implemented (scrypt N=2¹⁷, 128 MiB per hash, runs on the libuv thread pool).
- **Why:** Concurrent logins use roughly 128 MiB each and can starve the thread pool used by file and DNS work.
- **Action:** Size the VPS memory accordingly, set `UV_THREADPOOL_SIZE` (for example 8) for the API, and keep the edge login limits from B-2.
- Manual: yes · Credentials: no · Small

### B-4 · Redact secrets from access logs, P1
- **Status:** External configuration required. The API itself does not log request URLs.
- **Why:** Several URLs carry bearer secrets in the path: private downloads (`/api/downloads/<token>`, 5-minute lifetime), store order pages (`/go/orders/<id>/<key>` on portfolio hosts), calendar feeds (`/api/calendar/<token>`), private client links (`/s/<token>`) and one-click unsubscribe (`/api/audience/one-click/<token>`). Email tokens and `/subscriptions#…` are in URL fragments and never reach the server.
- **Action:** Configure Caddy log filters to redact the last path segment of those routes, or exclude them from access logs.
- **Verify:** Open each kind of link in staging and check the Caddy log.
- Manual: yes · Credentials: no · Small

### B-5 · Database least privilege, P1
- **Status:** Missing (one role for everything).
- **Action:** Use a migration role (DDL) only for `pnpm migrate`; give the runtime role DML on application tables only; create a separate read-only/moderation role for operators.
- Manual: yes · Credentials: Neon · Small

### B-6 · Object storage permissions, P0
- **Status:** External configuration required.
- **Action:** Private R2 bucket (no public access); API token limited to that bucket with object read/write; CORS allowing `PUT` with `Content-Type` from `APP_ORIGIN` only (presigned uploads are browser → R2).
- **Verify:** Anonymous GET of an object URL fails; an upload from the studio succeeds; an unpublished image returns 404 to a signed-out browser; a metric screenshot and a product file open only for their owner (or through a valid download link).
- Manual: yes · Credentials: R2 · Small

### B-7 · Dependency hygiene, P1
- **Status:** `sharp` upgraded to 0.35.5 (three high advisories in its image decoders) and libvips restricted to JPEG/PNG/WebP loaders. Remaining on 15 November: one moderate advisory in `minimatch` via `typescript-eslint` (development tooling only). Not re-audited since the December dependency changes.
- **Action:** Run `pnpm audit` now and in CI; update Next.js, Fastify and sharp regularly.
- Manual: no · Credentials: no · Small

### B-8 · Operator account protection, P1
- **Status:** Implemented server-side authorization; no MFA exists.
- **Action:** Grant `/admin` (`pnpm admin grant`) only to operators using unique long passwords; consider adding TOTP for admins before growing the team.
- Manual: yes · Credentials: no · Small (process) / Medium (MFA)

### B-9 · Smaller hardening items, P2
- Registration reveals whether an email exists (`409 already_exists`); acceptable for now, revisit if abused.
- CSP allows inline styles (`style-src 'unsafe-inline'`), required by the current design; scripts are nonce-locked.
- Document a secret-rotation procedure for `INTERNAL_TOKEN`/`BILLING_WEBHOOK_TOKEN` (requires restarting both services). Rotating `INTERNAL_TOKEN` breaks the order links already sent to buyers and changes every calendar feed address. It also signs visitors out of private client links (they open the link again) and resets the public-form throttles. Plan a way to re-send order links before ever rotating it.
- Manual: partly · Credentials: no · Small

## C. Infrastructure

### C-1 · Host and process layout, P0
- **Status:** External configuration required. The `Dockerfile` and `compose.yaml` added in December are a **development** stack: dev servers, bind-mounted source, MinIO instead of R2, local PostgreSQL. Do not deploy them as they are.
- **Action:** On the VPS: Node 24 LTS, pnpm 10.32.1, `pnpm install --frozen-lockfile`, `pnpm build` **with the production environment loaded** (`API_INTERNAL_ORIGIN` and `MAX_UPLOAD_BYTES` are baked into the Next build), then supervise `pnpm --filter @doodallery/api start` and `pnpm --filter @doodallery/web start` with restart-on-failure and memory limits. Build on Linux: the web build script uses POSIX `NODE_ENV=production …` syntax and fails in Windows `cmd`. If you prefer containers, write a separate production image (multi-stage, `pnpm build`, no bind mounts) and compose file.
- **Verify:** Reboot the VPS; both services and Caddy come back.
- Manual: yes · Credentials: no · Medium

### C-2 · PostgreSQL, P0
- **Action:** Neon project near São Paulo; `DATABASE_URL` = pooled, `DIRECT_DATABASE_URL` = direct (with `sslmode=require`); run `pnpm migrate` once per release before starting the API. There are 23 migrations, 0001–0023; the runner is checksum-locked and idempotent, and the next one is `0024`.
- **Verify:** `/api/health` 200 (it checks required columns).
- Manual: yes · Credentials: Neon · Small

### C-3 · Object storage, P0
- **Action:** `STORAGE_DRIVER=s3`, `S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com`, `S3_REGION=auto`, `S3_BUCKET`, keys (B-6). The CSP automatically allows the S3 endpoint for uploads.
- **Verify:** Upload, publish, unpublish, delete an artwork; object disappears after the next maintenance run past the 1-hour grace period.
- Manual: yes · Credentials: R2 · Small

### C-4 · DNS and platform identity, P0
- **Action:** `DOMAIN`, `www`, `app` and `*` → the VPS. Set `PLATFORM_DOMAIN`, `APP_ORIGIN=https://app.DOMAIN` (or the apex), `DOMAIN_TARGET` (CNAME target for artists, e.g. `sites.DOMAIN`) and `DOMAIN_TARGET_IP` (the VPS IPv4 for apex domains). Set `PLATFORM_NAME` (default `Doodallery`) to the same value on web and API: the web uses it for the brand and the API in commission and audience emails.
- Manual: yes · Credentials: DNS · Small

### C-5 · Creative tools rollout flag, P1
- **Status:** Implemented. `CREATIVE_TOOLS` defaults to **off** in production.
- **Why:** With it off, Comics/Characters/Projects/Shop are visible but show "not enabled on this server yet" and the API refuses new specialist pages/blocks.
- **Action:** Set `CREATIVE_TOOLS=on` once the legal texts (A-1) cover products and the private-download flow has been tested on R2.
- Manual: yes · Credentials: no · Small

### C-6 · Continuous integration, P1
- **Status:** Missing (no CI config in the repository).
- **Action:** Pipeline with PostgreSQL 16 service: `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm db:test:migrate`, `pnpm test:sql`, `pnpm test`, `pnpm build`; Playwright on demand. Note: visual baselines exist only for Linux/Chromium (`*-linux.png`), and the `/pricing` baselines are out of date since the phase 9 plan ladder (H-6).
- Manual: yes · Credentials: no · Medium

### C-7 · Audience email flag, P1
- **Status:** Implemented. `AUDIENCE_EMAIL` defaults to **off** in production.
- **Why:** With it off, series follows and the digital Mail Club are closed: no public signups, newsletters or chapter notices. Commission request emails use the same outbox and are not gated by this flag.
- **Action:** Set `AUDIENCE_EMAIL=on` after A-6 (verified Resend sender, unsubscribe headers checked) and after the privacy policy covers followers and members (F-1, F-5).
- Manual: yes · Credentials: no · Small

### C-8 · Store orders flag, P1
- **Status:** Implemented. `STORE_ORDERS` defaults to **off** in production. With it off only the showcase mode (external buy links) is offered, and the pricing page hides store orders, coupons and the unbranded checkout.
- **Why:** Cart, checkout and order pages handle buyer personal data and are covered by draft terms (D-6).
- **Action:** Turn it on only after the checklist in D-6. The comparison with the flag off has only been checked in the render test; confirm `/pricing` in staging with the flag off.
- Manual: yes · Credentials: no · Small

## D. Billing

### D-1 · Webhook endpoint configured, P0
- See A-5. URL must answer 200 directly (no redirect); events are persisted then reconciled by re-reading the provider, so duplicates and out-of-order delivery are safe.
- Manual: yes · Credentials: Asaas · Small

### D-2 · Final prices and fees, P0
- **Status:** Defaults in `packages/shared/src/plans.ts`; override with `PLAN_PRICES` (centavos). Prices were not changed by the December features, but the plans now carry many more quotas ([BILLING.md](BILLING.md)).
- **Action:** Decide prices including Asaas fees and taxes (A-10); the pricing page and checkout read the same catalog.
- Manual: yes · Credentials: no · Small

### D-3 · Cancellation and refund policy, P0
- **Status:** Implemented behavior: cancellation keeps access until period end, no proration, refunds handled in the Asaas dashboard and reflected by sync.
- **Action:** Make the published refund policy match the CDC 7-day right of withdrawal for online purchases (legal review, A-1) and document the operator refund procedure.
- Manual: yes · Credentials: Asaas · Small

### D-4 · Reconciliation monitoring, P1
- **Action:** Alert on subscriptions with `sync_error` and on `provider_events` unprocessed for more than one hour (both visible in `/admin` overview). Pix subscriptions are not auto-charged; confirm Asaas reminder emails are enabled.
- Manual: yes · Credentials: no · Small

### D-5 · Artist sales never pass through the platform, P2 (informational)
- Two store modes exist. The **showcase** (always available) sends buyers to the artist's own checkout link. **Manual orders** (`STORE_ORDERS`) take the order on the portfolio; the buyer pays the artist directly (Pix, transfer) and the artist confirms it in the studio. That confirmation records the sale in the ledger and issues the download links.
- The platform takes no fee per sale, holds no money and never uses the SaaS billing credentials for artist sales. Integrated payments (split) are deferred: they need a CNPJ, Asaas BaaS onboarding and legal work ([STORE-PAYMENTS.md](STORE-PAYMENTS.md) §6).

### D-6 · Store orders go-live checklist, P1 (before `STORE_ORDERS=on`)
- **Status:** Missing. The full list is [STORE-PAYMENTS.md](STORE-PAYMENTS.md) §3:
  1. legal review of the buyer and seller texts and summaries (A-1), then non-draft versions;
  2. `LEGAL_ENTITY_NAME` and `SUPPORT_EMAIL` set;
  3. the privacy policy names the platform as processor of buyer data and lists the sub-processors (a re-acceptance for all accounts);
  4. the terms of use cite the seller terms;
  5. a complaint channel for buyers without an account (today `/support/public` has only `copyright` and `other`) and an operator way to switch off one store's orders;
  6. edge log redaction (B-4);
  7. `Reply-To` tested on the real provider (A-6);
  8. an end-to-end staging run (A-9).
- **Also decide:** a data-processing agreement between platform and artist (§4.5), and whether a new seller-terms version closes open stores until re-accepted (§4.9).
- Manual: yes · Credentials: no · Medium (mostly legal)

## E. Reliability

### E-1 · Monitoring and alerting, P1
- **Status:** Health endpoint implemented; nothing monitors it.
- **Action:** External uptime checks on `https://app.DOMAIN/api/health` and a published portfolio. Alert on:
  - the API 5xx rate;
  - maintenance and scheduler failures (A-7);
  - `mail_outbox` rows parked with `attempts >= 10` (about 8–9 hours of exponential backoff after the first failure);
  - disk and memory.
- Manual: yes · Credentials: monitoring service · Small

### E-2 · Logs, P1
- **Status:** API writes structured JSON (pino) and never logs bodies, cookies or SQL values.
- **Action:** Persist and rotate logs (journald or a log service) with a defined retention period consistent with the privacy policy.
- Manual: yes · Credentials: no · Small

### E-3 · Incident and recovery runbook, P2
- **Action:** Short runbook: restart services, roll back a release (previous build + migrations are additive), restore from backup (A-8), rotate secrets (B-9), take a portfolio offline (`/admin` restriction), pause outgoing mail if it is going wrong: set `SCHEDULER_INTERVAL_SECONDS=0`, stop `pnpm jobs` and the hourly `pnpm cleanup` (it runs the tick as a catch-up), then restart the API.
- Manual: yes · Credentials: no · Small

### E-4 · Capacity notes, P2
- One API process with a 10-connection pool and 5 s acquisition timeout; Neon pooling handles bursts. Image processing (sharp) and scrypt are CPU/memory heavy: watch memory on the VPS.
- Several things are per process and work best with exactly one API process: rate limits, the public business cache (30 s), and the in-process minute tick. A second process would also run the tick, which is safe, but caches and limits would not be shared. See A-7 and B-2 before adding a second process.

## F. Legal and privacy

### F-1 · LGPD obligations, P0
- **Status:** Partially implemented: data export (`/me/export`, which now includes requests, audience, business and store data), account deletion (blocked with `409 open_orders` while a store order is open), cookie-free analytics, consent records.
- **Action:**
  - Identify the controller and the data-protection contact (encarregado) in the privacy policy.
  - List processors and **international transfers**: Neon, Cloudflare, Resend, and possibly your VPS provider, process data outside Brazil.
  - Cover the people who are not account holders: commission requesters, series followers and Mail Club members, and store buyers. For buyers the artist is the controller and the platform the processor ([STORE-PAYMENTS.md](STORE-PAYMENTS.md) §5).
  - Define retention for backups, logs, billing records and deleted accounts. The implemented retention needs legal confirmation: buyer address 180 days after delivery, buyer name/email/phone 5 years after the order, sent mail 30 days, throttle digests 1 day, closed imports 7 days.
  - Prepare an incident-notification procedure (ANPD and affected users).
- Manual: yes · Credentials: no · Medium (legal)

### F-2 · Copyright and takedown workflow, P1
- **Status:** Implemented: public notice form (`/legal/copyright`), report form on portfolios, `/admin` reports and restrictions with audit log.
- **Action:** Define response times, counter-notice/appeal handling and who reviews; monitor `/admin` daily at launch.
- Manual: yes · Credentials: no · Small

### F-3 · Mature content and acceptable use, P1
- **Action:** Decide the mature-content policy referenced in the terms and how it is enforced (reports + restriction). The terms still show `[DEFINE POLICY FOR ADULT OR MATURE ARTWORK]`.
- Manual: yes · Credentials: no · Small

### F-4 · Cookie notice, P2
- Essential cookies only: the session, `doodallery_lang`, and the private-link access cookies (one per unlocked page or gallery, 7 days). Analytics are cookie-free. Confirm with counsel that no banner is required and say so in the privacy policy.

### F-5 · Email to the public, P1
- **Status:** Implemented. Follows and Mail Club signups use double opt-in; every audience email has a one-click unsubscribe link and `List-Unsubscribe`/`List-Unsubscribe-Post` headers. Buyer data never enters the Mail Club.
- **Action:** Have counsel confirm the consent wording on the follow and signup forms. Make the seller terms forbid adding contacts without consent (they already do, as a draft). Decide who handles abuse complaints about an artist's newsletter.
- Manual: yes · Credentials: no · Small

## G. Performance

### G-1 · Image delivery caching, P1
- **Status:** Every image request goes edge → Next → Fastify → PostgreSQL authorization → R2 download. Public images use `Cache-Control: public, max-age=0, must-revalidate` with an ETag, favoring instant withdrawal on unpublish. Images behind client access (password or private link) are checked the same way.
- **Why:** Galleries with many images multiply API work and R2 read operations.
- **Action:** Measure in staging. Options: let the edge cache public images for a short time (e.g. 60 s) and accept that delay for withdrawal, or serve published images from R2 through signed/short-lived URLs. Never edge-cache images of protected pages.
- Manual: no · Credentials: no · Medium

### G-2 · Public page rendering, P2
- Each portfolio view reads the active snapshot from PostgreSQL (one joined query) and records an analytics hit. Pages with business blocks (events, public numbers, stock) also read live data. That read is cached in the API for 30 seconds per site (`apps/api/src/platform/public-cache.ts`) and dropped when events or stock change. Fine for launch; benchmark before raising catalog limits (`docs/PHASE3.md`).

### G-3 · Artwork discovery query, P2
- `/discover` (artwork search) scans all opted-in published snapshots on each request; the artist directory uses a GIN index. Add a materialized search table if discovery traffic grows.

### G-4 · Large libraries and autosave, P2
- Each draft save rewrites the site's page/gallery/artwork rows in one transaction. Measure with plan maximums (Studio plan limits) before raising them.

### G-5 · Imports at plan maximums, P2
- Folder/ZIP imports accept up to 200 files and 512 MiB, with a ZIP-bomb ratio check. Spreadsheet imports accept up to 50,000 rows on Studio. Neither has been measured on production-sized hardware. Run one of each at the maximum in staging and watch API memory and response times.

## H. Product and UX

### H-1 · Legal placeholders visible, P0
- Covered by A-1.

### H-2 · Creative sections notice in production, P1
- Covered by C-5. Until enabled, the four Create sections explain that creation is not enabled yet.

### H-3 · Color contrast, P1 (design decision)
- **Status:** An axe-core WCAG 2.1 AA scan of 18 pages found no missing labels/alt text but 615 low-contrast text nodes, all from the design's light secondary text (`text-ink/35`–`/45`, tags, captions). The December screens (business tools, store, checkout) were not scanned.
- **Action:** Decide whether to raise secondary text to ≥ 4.5:1 (roughly `ink/60` on the paper background). This changes the approved Base44 look, so it needs a design sign-off; update the visual baselines afterwards. Include the checkout and order pages in the next scan: buyers are not artists and may need more contrast.
- Manual: yes (decision) · Credentials: no · Medium

### H-4 · Missing account features, P2
- No MFA, no Google sign-in, one portfolio per account, no renewal/receipt emails from the platform (Asaas sends payment emails), demo template text is English in both languages.

### H-5 · Studio sidebar at short heights, P2
- Below ~900 px viewport height the lower navigation scrolls under the storage card. The new **Business** group (dashboard, events, sales and expenses, stock, store orders) makes the sidebar longer. Consider a more compact sidebar.

### H-6 · Visual baselines out of date, P2
- The `/pricing` screenshots (`*-linux.png`) predate the phase 9 plan ladder and will fail. Regenerate them on Linux. There are no Windows baselines; delete any `*-win32.png` a local run creates.

## I. Optional improvements after launch

- Remove the 18 MB of review archives tracked in `docs/recovery-review/` (or move them to release assets).
- Shared rate-limit store and stateless sessions checks only if scaling beyond one API process.
- Error tracking (e.g. Sentry) for the web and API.
- Reader accounts, marketplace payments (Phase 3 future work); integrated store payments once there is a CNPJ ([STORE-PAYMENTS.md](STORE-PAYMENTS.md) §6–7).
- Curated fair and open-call catalog (business tools phase 10, dropped on 28 December; `planner_events.catalog_id` stays null).
- Automated accessibility checks in CI (axe-core with Playwright).
