-- Scheduled chapters, series followers, the Mail Club and shop details.
-- Existing drafts and publication snapshots parse unchanged: every new draft
-- field is optional or has a default.

ALTER TABLE comic_chapters
  ADD COLUMN release_local text,
  ADD COLUMN release_zone text,
  ADD COLUMN release_at timestamptz,
  ADD CONSTRAINT comic_chapters_schedule CHECK (
    (release_local IS NULL) = (release_zone IS NULL) AND (release_local IS NULL) = (release_at IS NULL));
ALTER TABLE creative_pages ADD COLUMN follow boolean NOT NULL DEFAULT true;
ALTER TABLE digital_products ADD COLUMN format text CHECK (format IN ('digital','physical'));

-- One row per scheduled chapter. It survives draft rewrites so the release
-- job can record what it did; the draft keeps the author's local time.
CREATE TABLE chapter_releases (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 page_id uuid NOT NULL,
 chapter_id uuid NOT NULL,
 release_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','released','blocked','canceled')),
 reason text,
 released_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, page_id, chapter_id)
);
CREATE INDEX chapter_releases_due ON chapter_releases(release_at) WHERE status = 'pending';

-- A chapter is announced at most once: the first time it becomes public.
-- Chapters already public before this migration count as announced, so the
-- first publication afterwards does not email old chapters.
CREATE TABLE chapter_notices (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 page_id uuid NOT NULL,
 chapter_id uuid NOT NULL,
 announced_at timestamptz NOT NULL DEFAULT now(),
 recipients integer NOT NULL DEFAULT 0,
 PRIMARY KEY (site_id, page_id, chapter_id)
);
INSERT INTO chapter_notices(site_id, page_id, chapter_id)
SELECT s.id, (p->>'id')::uuid, (h->>'id')::uuid
FROM sites s
JOIN revisions r ON (r.site_id, r.id) = (s.id, s.published_id)
CROSS JOIN LATERAL jsonb_array_elements(r.snapshot->'pages') p
CROSS JOIN LATERAL jsonb_array_elements(coalesce(p->'creative'->'chapters', '[]'::jsonb)) h
ON CONFLICT DO NOTHING;

-- Separate memberships per list: leaving the Mail Club keeps series follows.
-- The token only confirms or ends this one membership.
CREATE TABLE audience_members (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 list text NOT NULL CHECK (list IN ('series','club')),
 page_id uuid,
 email text NOT NULL CHECK (email = lower(email)),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','unsubscribed')),
 token text NOT NULL UNIQUE,
 mailed_at timestamptz,
 confirmed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id),
 CHECK ((list = 'series') = (page_id IS NOT NULL))
);
CREATE UNIQUE INDEX audience_membership ON audience_members(
  site_id, list, coalesce(page_id, '00000000-0000-0000-0000-000000000000'::uuid), email);
CREATE INDEX audience_confirmed ON audience_members(site_id, list, page_id) WHERE status = 'confirmed';

-- Mail Club newsletters. The client supplies the ID, so a retried send is a no-op.
CREATE TABLE club_broadcasts (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL,
 subject text NOT NULL,
 body text NOT NULL,
 recipients integer NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id)
);
CREATE INDEX club_broadcasts_recent ON club_broadcasts(site_id, created_at DESC);
