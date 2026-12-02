-- Commission requests submitted from published portfolios, a durable mail
-- outbox shared by every notification, and a privacy-preserving throttle.
-- Additive only: no existing column changes meaning.

CREATE TABLE commission_requests (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 -- The type is copied by name: the artist may rename or delete it later.
 type_id uuid,
 type_name text NOT NULL,
 intake text NOT NULL CHECK (intake IN ('request','waitlist')),
 name text NOT NULL,
 email text NOT NULL CHECK (email = lower(email)),
 description text NOT NULL,
 deadline date,
 budget_min numeric CHECK (budget_min BETWEEN 0 AND 1000000),
 budget_max numeric CHECK (budget_max BETWEEN 0 AND 1000000),
 currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
 refs jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(refs) = 'array'),
 status text NOT NULL DEFAULT 'received'
   CHECK (status IN ('received','talking','accepted','declined','done','archived')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id),
 CHECK (budget_min IS NULL OR budget_max IS NULL OR budget_min <= budget_max)
);
CREATE INDEX commission_requests_inbox ON commission_requests(site_id, created_at DESC);

-- Public form submissions per keyed client digest (never a raw address).
-- Rows older than a day are deleted by maintenance.
CREATE TABLE throttle_hits (
 bucket text NOT NULL,
 source text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX throttle_lookup ON throttle_hits(bucket, source, created_at);
CREATE INDEX throttle_age ON throttle_hits(created_at);

-- Every notification is queued here in the transaction that causes it. The
-- unique dedupe key makes retries and reprocessing idempotent; delivery
-- happens after commit and is retried by maintenance.
CREATE TABLE mail_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 site_id uuid REFERENCES sites ON DELETE CASCADE,
 dedupe_key text NOT NULL UNIQUE,
 kind text NOT NULL,
 recipient text NOT NULL,
 subject text NOT NULL,
 body text NOT NULL,
 headers jsonb NOT NULL DEFAULT '{}',
 attempts integer NOT NULL DEFAULT 0,
 last_error text,
 created_at timestamptz NOT NULL DEFAULT now(),
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 sent_at timestamptz
);
CREATE INDEX mail_outbox_due ON mail_outbox(next_attempt_at) WHERE sent_at IS NULL;
CREATE INDEX mail_outbox_sent ON mail_outbox(sent_at) WHERE sent_at IS NOT NULL;
