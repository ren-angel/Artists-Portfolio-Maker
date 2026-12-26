-- Ledger: sales, expenses, fees and refunds the artist records, linked to
-- planner events when they happened at one, and screenshots of metrics from
-- other platforms. Money is integer centavos. Import tables come with the
-- import phase; item and variant links come with inventory.

CREATE TABLE ledger_entries (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK (kind IN ('sale','expense','fee','refund')),
 occurred_on date NOT NULL,
 amount integer NOT NULL CHECK (amount > 0 AND amount <= 100000000),
 currency char(3) NOT NULL DEFAULT 'BRL',
 quantity integer CHECK (quantity IS NULL OR quantity BETWEEN 1 AND 100000),
 channel text NOT NULL DEFAULT 'other'
   CHECK (channel IN ('event','store','external_store','commission','instagram','other')),
 event_id uuid,
 description text NOT NULL DEFAULT '' CHECK (length(description) <= 300),
 category text NOT NULL DEFAULT '' CHECK (length(category) <= 60),
 source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','store','import')),
 -- Deduplicates automatic entries (order:<id>:sale, planner:<event>:booth)
 -- and imported rows (hash of the row).
 source_key text CHECK (source_key IS NULL OR length(source_key) BETWEEN 1 AND 200),
 import_id uuid,
 voided_at timestamptz,
 version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id),
 UNIQUE (site_id, source_key),
 FOREIGN KEY (site_id, event_id) REFERENCES planner_events (site_id, id) ON DELETE SET NULL (event_id)
);
CREATE INDEX ledger_entries_day ON ledger_entries (site_id, occurred_on);
CREATE INDEX ledger_entries_event ON ledger_entries (site_id, event_id) WHERE event_id IS NOT NULL;
CREATE INDEX ledger_entries_channel ON ledger_entries (site_id, channel, occurred_on);
-- Rolling monthly quota of manual and imported entries.
CREATE INDEX ledger_entries_created ON ledger_entries (site_id, created_at) WHERE source <> 'store';

-- Store entries are what the platform recorded and cannot be edited or
-- deleted. Two exceptions: the tenant is being deleted (the site row is
-- already gone in a cascade), and an event deletion clearing event_id.
CREATE FUNCTION ledger_store_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.source <> 'store' THEN
   RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM sites WHERE id = OLD.site_id) THEN
   RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
 END IF;
 IF TG_OP = 'UPDATE' AND NEW.event_id IS NULL
    AND (to_jsonb(NEW) - 'event_id') = (to_jsonb(OLD) - 'event_id') THEN
   RETURN NEW;
 END IF;
 RAISE EXCEPTION 'store ledger entries are immutable' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER ledger_store_immutable BEFORE UPDATE OR DELETE ON ledger_entries
 FOR EACH ROW EXECUTE FUNCTION ledger_store_immutable();

CREATE TABLE ledger_attachments (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 file_id uuid NOT NULL,
 platform text NOT NULL DEFAULT '' CHECK (length(platform) <= 40),
 captured_on date NOT NULL,
 caption text NOT NULL DEFAULT '' CHECK (length(caption) <= 300),
 -- [{"name":"Seguidores","value":1200}, …], typed by the artist.
 figures jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(figures) = 'array' AND jsonb_array_length(figures) <= 12),
 event_id uuid,
 version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id),
 UNIQUE (site_id, file_id),
 FOREIGN KEY (site_id, file_id) REFERENCES private_files (site_id, id) ON DELETE CASCADE,
 FOREIGN KEY (site_id, event_id) REFERENCES planner_events (site_id, id) ON DELETE SET NULL (event_id)
);
CREATE INDEX ledger_attachments_day ON ledger_attachments (site_id, captured_on);
