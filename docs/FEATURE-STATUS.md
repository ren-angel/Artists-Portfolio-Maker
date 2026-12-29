# Feature status · 28 December 2026

"Working" means implemented end to end and exercised by automated tests against local PostgreSQL, local file storage, file mail and the mock billing provider. Nothing here has run against production providers. Test files are in `tests/` (API/unit) and `tests/browser/` (Playwright).

| Status | Meaning |
| --- | --- |
| Working | UI, API and database wired; automated tests pass locally |
| Working, externally unverified | Same, but the real provider/infrastructure path has never been exercised |
| Disabled by flag | Implemented; an operator setting must enable it in production |
| Partial | Usable, with a documented gap |
| Missing | Not implemented |

## Phase 1 - portfolio builder

| Feature | Status | Notes | Tests |
| --- | --- | --- | --- |
| Registration, login, logout, sessions | Working | scrypt hashes, opaque SHA-256-stored sessions, `__Host-` cookie in production | `api.test.ts`, `security.test.ts`, `artist.spec.ts` |
| Email verification and password reset | Working, externally unverified | Local file mail only; Resend driver never sent a real message | `api.test.ts`, `artist.spec.ts` |
| Portfolio creation and onboarding | Working | One site per account (`MAX_SITES=1`) | `artist.spec.ts` |
| Four templates (Gallery, Creative, Showcase, Story) | Working | Same renderer for editor, preview, public and demos | `render.test.ts`, `visual.spec.ts` |
| Block editor (add, reorder, properties, autosave, undo/redo, conflict detection) | Working | | `creative.spec.ts`, `api.test.ts` |
| Pages and navigation order | Working | | `artist.spec.ts`, `studio-sections.spec.ts` |
| Galleries and memberships | Working | | `api.test.ts`, `platform.test.ts` |
| Artwork uploads (JPEG/PNG/WebP), replacement, featured work | Working, externally unverified | Local storage tested; S3/R2 presigned PUT and CORS never tested | `api.test.ts`, `model.test.ts`, `artist.spec.ts` |
| Draft, preview, publish, unpublish | Working | Immutable snapshot, image pins, withdrawal | `api.test.ts`, `artist.spec.ts` |
| Public subdomains (`handle.PLATFORM_DOMAIN`) | Working, externally unverified | Host routing tested; wildcard DNS/TLS needs the production edge | `artist.spec.ts` (host routing) |

## Phase 2 - commercial

| Feature | Status | Notes | Tests |
| --- | --- | --- | --- |
| Plans and entitlements (Free, Artist, Studio) | Working | Enforced on the server; downgrades keep content | `plans.test.ts`, `billing.test.ts` |
| Subscription checkout, renewal, grace, cancellation, plan changes | Working (mock), externally unverified (Asaas) | Asaas sandbox never exercised; webhook token check unit-tested | `billing.test.ts`, `asaas.test.ts`, `billing.spec.ts` |
| Commissions (status, prices, examples, terms, contacts) | Working | Contact clicks counted through a non-open redirect (route verified manually in the Phase 2 audit, no automated test) | `platform.test.ts`, `render.test.ts` |
| Custom domains (artist-owned) | Working, externally unverified | TXT proof, CNAME/A check, TLS probe, `tls-ask` gate; needs an on-demand-TLS edge (e.g. Caddy) | `platform.test.ts`, `domain.test.ts` |
| Analytics (cookie-free aggregates, advanced reports) | Working | | `platform.test.ts`, `domain.test.ts` |
| Advanced customization (palettes, type, corners, grids, backgrounds) | Working | Individual options are not covered by automated tests; templates with default themes are | `render.test.ts`, `visual.spec.ts` |
| Administration console and audit log | Working | Grant with `pnpm admin grant email` | `platform.test.ts` |
| Legal pages, consents, data export, support, takedown form | Partial | Texts are drafts marked for legal review; `LEGAL_ENTITY_NAME`/`SUPPORT_EMAIL` placeholders | `platform.test.ts` |

## Phase 3 - creative tools

| Feature | Status | Notes | Tests |
| --- | --- | --- | --- |
| Studio sections Comics, Characters, Projects, Shop | Working (**activated in this pass**) | Previously listed as "Coming soon" in the sidebar; now real sections filtering Pages by kind | `studio-sections.spec.ts` |
| Comics/webtoons: series, chapters, ordered panels, mobile reader (scroll, page, manga) | Working; **disabled by flag in production** | `CREATIVE_TOOLS` defaults off when `NODE_ENV=production`; existing content stays editable | `creative.spec.ts`, `platform.test.ts`, `domain.test.ts` |
| Original character profiles and creative projects | Working; disabled by flag in production | Custom fields, related pages, illustration sequences | `platform.test.ts` |
| Advanced editor: columns, layers, saved sections, page history/restore | Working; new authoring disabled by flag in production | | `creative.spec.ts`, `platform.test.ts` |
| Artist integrations: YouTube privacy-enhanced embed, profile links | Working | No OAuth, no import/sync | `render.test.ts` |
| Digital products: listings with artist-hosted checkout | Working; disabled by flag in production | Payment happens on the artist's store; no purchase records | `platform.test.ts` |
| Digital products: private wallpaper delivery with 5-minute grants | Working, externally unverified | Paid plans; grants issued manually by the artist | `platform.test.ts` |
| Integrated marketplace payments | Missing (by design) | No seller onboarding, settlement or refunds; needs provider and legal work | - |
| Public artist directory and artwork discovery | Working | Opt-in; excludes unpublished, opted-out and restricted accounts; 24 per page | `platform.test.ts`, `marketing.spec.ts` |
| Additional blocks (comparison, carousel, process, timeline, cards) | Working | Columns, character cards and video are tested; comparison, carousel, process and timeline rendering is not individually tested | `render.test.ts`, `platform.test.ts` |

## Creator tools (2 December 2026)

See [CREATOR-TOOLS.md](CREATOR-TOOLS.md). Database-backed suites were written but not run in the authoring environment (no PostgreSQL available). They first ran against the Docker Compose stack on 24 December 2026 (business tools phase 0) and pass.

| Feature | Status | Notes | Tests |
| --- | --- | --- | --- |
| Commission request form, studio inbox, statuses, emails | Implemented, unit-tested | Open / waitlist / closed; honeypot, per-client and per-email throttles, monthly plan quota | `creator-tools.test.ts`, `creator-flows.test.ts`*, `creator-tools.spec.ts`* |
| Scheduled chapters with timezone, single-chapter release, one notice per chapter | Implemented, unit-tested | Released by the minute tick; other draft edits stay unpublished | `creator-tools.test.ts`, `creator-flows.test.ts`* |
| Series follows by email (double opt-in, unsubscribe, one-click) | Implemented; **off in production by flag** | `AUDIENCE_EMAIL` | `creator-flows.test.ts`*, `creator-tools.spec.ts`* |
| Mail Club: digital (newsletter, preview, test send) or physical (external join link) | Implemented; digital part gated by `AUDIENCE_EMAIL` | Paid plans | same |
| Shop: price, currency, availability, physical/digital, per-product buy link, store button | Implemented | Checkout, shipping and refunds stay on the artist's store | `creator-tools.test.ts` |
| Folder/ZIP import with preview, content export | Implemented, unit-tested | Quotas, formats, size, ratio and path checks; cleanup on abort or expiry | `creator-tools.test.ts`, `creator-flows.test.ts`* |
| Password / private-link client access, image authorization, noindex | Implemented, unit-tested | Paid plans | `creator-tools.test.ts`, `creator-flows.test.ts`*, `creator-tools.spec.ts`* |
| Hide "Made with Doodallery" on paid plans | Implemented | Free always shows it | `creator-tools.test.ts` |

\* database-backed; written on 2 December, first run on 24 December 2026 against the Docker Compose stack (see [BUSINESS-TOOLS-PLAN.md](BUSINESS-TOOLS-PLAN.md), phase 0).

## Business tools (24–28 December 2026)

See [BUSINESS-TOOLS-PLAN.md](BUSINESS-TOOLS-PLAN.md). These suites ran against local PostgreSQL and the Docker Compose stack at the end of each phase.

| Feature | Status | Notes | Tests |
| --- | --- | --- | --- |
| Fairs and events: deadlines, statuses, checklists | Working | Active events limited by plan (15 / 150 / unlimited) | `planner.test.ts`, `planner.spec.ts` |
| Reminders in the studio and by email, iCal feeds | Working, externally unverified | Email through local file mail only; email reminders and the public calendar are paid features | `planner.test.ts`, `planner-reminders.spec.ts` |
| Sales and expenses, dashboard, reports, metric screenshots | Working | Monthly entry quota; report depth by plan | `ledger.test.ts`, `ledger.spec.ts` |
| Stock: items, variants, movements | Working | | `inventory.test.ts`, `inventory.spec.ts` |
| Spreadsheet import and export (CSV, XLSX, Notion), seasonality, Studio report | Working | XLSX and Notion on paid plans; CSV export always, in any volume | `spreadsheets.test.ts`, `tabular.test.ts`, `spreadsheets.spec.ts` |
| Public business blocks (events, numbers, stock) and visibility | Working | | `business-public.test.ts`, `business-public.spec.ts` |
| Store: cart, manual orders, coupons, stock holds, order emails | Working; **disabled by flag in production** | `STORE_ORDERS`; buyers pay the artist directly; no gateway, no fee per sale | `commerce.test.ts`, `store.spec.ts` |
| Store buyer and seller terms, seller contact, Reply-To | Partial | Texts are drafts pending legal review ([STORE-PAYMENTS.md](STORE-PAYMENTS.md) §4); real email delivery not tested | `commerce.test.ts`, `domain.test.ts`, `store.spec.ts` |
| Plan ladder, pricing page and grouped comparison | Working | Every quota and feature is shown; product pages count against the store quota, not the page limit | `plans.test.ts`, `billing.test.ts`, `marketing.spec.ts`, `billing.spec.ts` |
| Integrated store payments (split) | Missing (deferred) | Needs a company registration (CNPJ), provider and legal work | - |

## Not implemented

| Feature | Notes |
| --- | --- |
| Multi-factor authentication | Present in the Base44 prototype (`mfa` route) only |
| Google sign-in, "keep me signed in" toggle on the form | Omitted from the restoration; the API supports `remember` |
| Multiple portfolios per account | Data model allows it; studio assumes one site |
| Reader accounts, automatic external purchase verification | Listed as future work in `PHASE3.md` |
| Email notifications for billing and moderation (receipts, renewal reminders, report outcomes) | Asaas sends its own payment emails |

## Known product gaps

- **Color contrast**: an axe-core WCAG 2.1 AA scan flagged low-contrast secondary text on every audited page (the design's `text-ink/35`–`/45` tones). Changing it alters the approved visual design; see `PRODUCTION-DEPLOYMENT-TODO.md` H-3.
- At viewport heights below ~900px the studio sidebar scrolls to reach Plan & billing and Settings (Settings is also in the footer and Plan & billing opens from the plan badge).
- Public SSR reads and image requests are not cached at an edge; see the performance section of the deployment TODO.
