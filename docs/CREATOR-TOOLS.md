# Creator tools

Commission requests, series follows and scheduled chapters, the Mail Club, the shop, folder/ZIP import and content export, and client access. Added on 2 December 2026 (migrations `0011`–`0014`). The database-backed suites first ran on 24 December (business tools phase 0, see [BUSINESS-TOOLS-PLAN.md](BUSINESS-TOOLS-PLAN.md)). Feature status is in [FEATURE-STATUS.md](FEATURE-STATUS.md), plan quotas in [BILLING.md](BILLING.md) and the production checklist in [PRODUCTION-DEPLOYMENT-TODO.md](PRODUCTION-DEPLOYMENT-TODO.md).

The store with cart and manual orders came later (business tools phase 7) and is documented in [STORE-PAYMENTS.md](STORE-PAYMENTS.md).

## Flags and settings

| Variable | Default | Effect |
| --- | --- | --- |
| `AUDIENCE_EMAIL` | `on` in development, `off` in production | Series follows, Mail Club signups, newsletters and chapter notices. Turn on once `MAIL_FROM` is a verified Resend sender. Commission request emails are not gated by it. |
| `SCHEDULER_INTERVAL_SECONDS` | `60` | Seconds between in-process ticks (see Jobs). `0` disables the ticker; then run `pnpm jobs` every minute. |
| `CREATIVE_TOOLS` | `on` in development, `off` in production | Comics, characters, projects and shop pages (existing content stays editable). |
| `CHAPTERS_PER_PLAN_PAGE` | `2` | Total chapter allowance = effective additional-page quota × this multiplier. |
| `PLATFORM_NAME` | `Doodallery` | Brand name in the web app and in commission and audience emails. Set the same value on web and API. |

## Features

### Commission requests (`commissions` module)
- A public request form on the commission page, set to open, waitlist or closed. Submissions go through `/forms/<action>` on the portfolio host, then to `POST /internal/public/:handle/requests`.
- Spam protection: honeypot field; durable throttles of 5 requests per visitor per hour and 3 per email per day per portfolio (`throttle_hits`); a monthly plan quota (`requestsPerMonth`).
- Studio inbox: `GET /sites/:site/requests`, `PATCH /sites/:site/requests/:id`. Statuses: `received`, `talking`, `accepted`, `declined`, `done`, `archived`.
- The client and the artist both get an email through the mail outbox; the artist's copy has `Reply-To` set to the client. Both are sent right after the request is saved, and failures are retried by the minute tick.

### Series follows and scheduled chapters (`audience`, `portfolio` modules)
- A chapter can be scheduled for a date and time in a time zone. The minute tick publishes only that chapter; other draft edits stay unpublished. Each released chapter sends one notice to the series' followers.
- Following uses double opt-in: `POST /audience/confirm` confirms, `POST /audience/unsubscribe` and `POST /audience/one-click/:token` unsubscribe. The `/subscriptions` page handles the links from the emails, with the token in the URL fragment.
- Signups are throttled to 6 per visitor per hour and 4 per email per day per portfolio. Membership statuses: `pending`, `confirmed`, `unsubscribed`.

### Mail Club (`audience` module, paid plans)
- **Digital:** newsletter with preview and test send (`POST /sites/:site/club/test`, `POST /sites/:site/club/broadcasts`), limited by `broadcastsPerMonth` over 30 days. Needs `AUDIENCE_EMAIL=on`.
- **Physical:** an external join link, with no email sent by the platform.
- Members and followers together count against `subscribers`. Every audience email carries `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.

### Shop listings (`products` module)
- Price, currency, availability, physical or digital, a per-product buy link (`/go/buy/<page>`) and a store button. Checkout, shipping and refunds stay on the artist's own store.
- Private digital files are delivered through 5-minute download grants (`/api/downloads/<token>`).
- Manual orders on the portfolio itself are a later feature behind `STORE_ORDERS` ([STORE-PAYMENTS.md](STORE-PAYMENTS.md)).

### Folder/ZIP import and content export (`migration` module)
- `POST /sites/:site/imports`, then `…/imports/:id/items` per file, then `…/commit` or `DELETE`. The result is a hidden draft gallery or project.
- Limits: 200 files, 512 MiB per archive, the plan's per-file size and remaining storage, and a compression ratio of at most 200:1 (ZIP-bomb check). Paths are validated.
- An open import expires after 2 hours. The hourly job removes expired imports and their files and deletes closed imports after 7 days.
- `GET /sites/:site/content-export` streams a ZIP of the site's content (6 per hour).

### Client access (`access` module, paid plans)
- Password protection and revocable private links for pages and galleries (`/sites/:site/access/...`); the number of links is limited by `shareLinks`.
- A private link `/s/<token>` on the portfolio host sets one access cookie per item, valid for 7 days, sealed with `INTERNAL_TOKEN`. Protected items are `noindex`, and their images go through the same check.
- Password unlocks are throttled to 10 per visitor per item every 15 minutes, and link redemptions to 30 per visitor every 15 minutes.

### Platform credit
- Paid plans can hide "Made with Doodallery" (`removeBranding`); Free always shows it.

## Jobs

The minute tick (`apps/api/src/jobs/scheduler.ts`) releases scheduled chapters, sends planner reminders, expires unpaid store orders and delivers the mail outbox, in that order. It runs:
- inside the API every `SCHEDULER_INTERVAL_SECONDS`, or
- once per call with `pnpm jobs` (`apps/api/src/jobs/minute.ts`) from cron or a platform scheduler, or
- as a catch-up step of the hourly `pnpm cleanup`.

Overlapping runs are safe: releases lock their site, and outbox rows are claimed with `SKIP LOCKED` and deduplicated by key.

The outbox retries failed messages with exponential backoff (1, 2, 4 … minutes, capped at 6 hours). After 10 failed attempts a message is parked and stays visible for an operator. Alert on `mail_outbox` rows with `attempts >= 10`. Sent messages are deleted after 30 days and throttle hits after 1 day.

## Plan quotas

| Quota or feature | Free | Artist | Studio |
| --- | --- | --- | --- |
| Commission sections and requests (per 30 days) | - | 100 | 500 |
| Followers and Mail Club members | 100 | 2,000 | 10,000 |
| Mail Club newsletters per month | - | 4 | 12 |
| Private client links | - | 20 | 100 |
| Hide platform credit | - | ✓ | ✓ |

Source: `packages/shared/src/plans.ts`. The full table, with business tools and the store, is in [BILLING.md](BILLING.md).

## Production notes

- Apply migrations `0011`–`0014` (and the later ones) before deploying the API.
- Keep `AUDIENCE_EMAIL=off` until the Resend sender is verified and the privacy policy covers followers, members and commission requesters.
- Redact or exclude from edge access logs the secret path segments of `/s/<token>` and `/api/audience/one-click/<token>`. `/subscriptions#…` keeps its token in the fragment, which never reaches the server.
- Rotating `INTERNAL_TOKEN` signs visitors out of private links (they open the link again) and resets the public-form throttles.

## Known limits

- Mail has only run through the local file driver; delivery, `List-Unsubscribe` handling and the `Reply-To` on the artist's commission email are untested on Resend.
- Shop listings record no purchases; payment happens on the artist's store unless manual orders are on.
- Commission price ranges are display text in reais (not centavos), recorded as technical debt in [BUSINESS-TOOLS-PLAN.md](BUSINESS-TOOLS-PLAN.md) §0, C3.
