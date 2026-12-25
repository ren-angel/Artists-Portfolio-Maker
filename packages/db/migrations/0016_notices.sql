-- In-app notices (notifications context). Reminders, low stock, new orders
-- and similar items appear in the studio. The text is resolved in the web
-- app from `title_key` and `params`, so it follows the studio language. The
-- unique dedupe key makes re-running a job or retrying a request idempotent.
CREATE TABLE app_notices (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 dedupe_key text NOT NULL UNIQUE CHECK (length(dedupe_key) BETWEEN 1 AND 200),
 kind text NOT NULL CHECK (length(kind) BETWEEN 1 AND 60),
 title_key text NOT NULL CHECK (length(title_key) BETWEEN 1 AND 80),
 params jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(params) = 'object'),
 link text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(),
 read_at timestamptz,
 dismissed_at timestamptz,
 PRIMARY KEY (site_id, id)
);
CREATE INDEX app_notices_inbox ON app_notices(site_id, created_at DESC) WHERE dismissed_at IS NULL;
