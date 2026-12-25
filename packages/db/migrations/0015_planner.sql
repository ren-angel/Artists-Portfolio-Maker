-- Business planner (phase 1): fairs, events and open calls an artist tracks,
-- their status history, photos picked from the library, reminder rules and
-- calendar feeds (used from phase 2), the site's time zone and the per-module
-- public visibility switches. Additive only.

-- The artist's IANA time zone. Dates such as "the event is over" and reminder
-- times are computed in it. `time_zone_set_at` stays null until the browser
-- or the artist chooses a zone, so the studio fills it in only once.
ALTER TABLE sites
  ADD COLUMN time_zone text NOT NULL DEFAULT 'America/Sao_Paulo' CHECK (length(time_zone) BETWEEN 1 AND 64),
  ADD COLUMN time_zone_set_at timestamptz;

-- Master switch per business module. No row means private.
CREATE TABLE business_visibility (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 module text NOT NULL CHECK (module IN ('events','past_events','metrics','stock')),
 public boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, module)
);

CREATE TABLE planner_events (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
 organizer text NOT NULL DEFAULT '',
 city text NOT NULL DEFAULT '',
 address text NOT NULL DEFAULT '',
 starts_on date,
 ends_on date,
 application_opens date,
 application_closes date,
 rules_url text NOT NULL DEFAULT '',
 rules_notes text NOT NULL DEFAULT '',
 -- Money in minor units (centavos). Null means "not known yet".
 currency char(3) NOT NULL DEFAULT 'BRL' CHECK (currency ~ '^[A-Z]{3}$'),
 application_fee integer CHECK (application_fee BETWEEN 0 AND 100000000),
 booth_price integer CHECK (booth_price BETWEEN 0 AND 100000000),
 payment_status text NOT NULL DEFAULT 'none' CHECK (payment_status IN ('none','pending','paid')),
 paid_amount integer CHECK (paid_amount BETWEEN 0 AND 100000000),
 paid_on date,
 payment_due date,
 status text NOT NULL DEFAULT 'interest' CHECK (status IN
   ('interest','open_call','applied','awaiting_result','approved','rejected','paid','confirmed','attended','canceled')),
 result_notes text NOT NULL DEFAULT '',
 notes text NOT NULL DEFAULT '',
 tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 12),
 visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','public')),
 -- Platform catalog entry this event was copied from (phase 10 adds the
 -- catalog table and its foreign key).
 catalog_id uuid,
 version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id),
 CHECK (ends_on IS NULL OR (starts_on IS NOT NULL AND ends_on >= starts_on)),
 CHECK (application_opens IS NULL OR application_closes IS NULL OR application_closes >= application_opens)
);
CREATE INDEX planner_events_starts ON planner_events(site_id, starts_on);
CREATE INDEX planner_events_status ON planner_events(site_id, status);
CREATE INDEX planner_events_closing ON planner_events(site_id, application_closes)
  WHERE status IN ('interest','open_call');
CREATE INDEX planner_events_public ON planner_events(site_id, ends_on)
  WHERE visibility = 'public';
-- The daily job that marks confirmed events as attended.
CREATE INDEX planner_events_confirmed ON planner_events(site_id, ends_on, starts_on)
  WHERE status = 'confirmed';

-- Audit trail of status changes.
CREATE TABLE planner_status_log (
 site_id uuid NOT NULL,
 id bigint GENERATED ALWAYS AS IDENTITY,
 event_id uuid NOT NULL,
 from_status text,
 to_status text NOT NULL,
 actor text NOT NULL DEFAULT 'artist' CHECK (actor IN ('artist','system')),
 at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id),
 FOREIGN KEY (site_id, event_id) REFERENCES planner_events ON DELETE CASCADE
);
CREATE INDEX planner_status_log_event ON planner_status_log(site_id, event_id, at);

-- Photos of an event, picked from the artwork library (no new upload).
-- There is deliberately no foreign key to artworks: every draft save deletes
-- and re-inserts the site's artwork rows (portfolio writeDraft), so a
-- cascading key would wipe the photos on each save and a restricting key
-- would block removing a work from the library. Instead a trigger checks
-- the artwork on insert (same tenant), and a deferred trigger removes the
-- photo at commit when its artwork is really gone.
CREATE TABLE planner_event_photos (
 site_id uuid NOT NULL,
 event_id uuid NOT NULL,
 art_id uuid NOT NULL,
 position integer NOT NULL CHECK (position >= 0),
 PRIMARY KEY (site_id, event_id, art_id),
 FOREIGN KEY (site_id, event_id) REFERENCES planner_events ON DELETE CASCADE
);
CREATE INDEX planner_event_photos_art ON planner_event_photos(site_id, art_id);

CREATE FUNCTION planner_photo_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM artworks WHERE site_id = NEW.site_id AND id = NEW.art_id) THEN
   RAISE EXCEPTION 'artwork % does not belong to site %', NEW.art_id, NEW.site_id
     USING ERRCODE = 'foreign_key_violation';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER planner_photo_check BEFORE INSERT OR UPDATE OF site_id, art_id ON planner_event_photos
  FOR EACH ROW EXECUTE FUNCTION planner_photo_check();

CREATE FUNCTION planner_photo_prune() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM planner_event_photos p
  WHERE p.site_id = OLD.site_id AND p.art_id = OLD.id
    AND NOT EXISTS (SELECT 1 FROM artworks a WHERE a.site_id = OLD.site_id AND a.id = OLD.id);
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER planner_photo_prune AFTER DELETE ON artworks
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION planner_photo_prune();

-- Reminder rules (phase 2). With no rows the code defaults apply.
CREATE TABLE reminder_rules (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK (kind IN ('application_closing','payment_due','event_soon','log_sales')),
 offset_days integer NOT NULL CHECK (offset_days BETWEEN 0 AND 60),
 channel text NOT NULL DEFAULT 'app' CHECK (channel IN ('app','email')),
 enabled boolean NOT NULL DEFAULT true,
 PRIMARY KEY (site_id, id),
 UNIQUE (site_id, kind, offset_days, channel)
);

-- iCal feeds (phase 2). The token itself is never stored, only its digest.
CREATE TABLE calendar_feeds (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
 scope text NOT NULL CHECK (scope IN ('private','public')),
 filter jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(filter) = 'object'),
 token_digest text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 revoked_at timestamptz,
 last_used_at timestamptz,
 PRIMARY KEY (site_id, id)
);
