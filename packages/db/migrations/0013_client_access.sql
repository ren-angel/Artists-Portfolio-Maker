-- Client access to pages and galleries by password or revocable private
-- link. Protection is an account-level setting: it applies immediately to
-- the active publication without republishing.
CREATE TABLE protected_items (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind IN ('page','gallery')),
 item_id uuid NOT NULL,
 -- Optional: an item can be shared only through private links.
 password_hash text,
 -- Changing the password or revoking access bumps the version and ends
 -- every access cookie issued for the previous one.
 version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, kind, item_id)
);
-- Only the SHA-256 digest of a link token is stored.
CREATE TABLE share_links (
 site_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 kind text NOT NULL,
 item_id uuid NOT NULL,
 token_digest text NOT NULL UNIQUE,
 label text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(),
 revoked_at timestamptz,
 PRIMARY KEY (site_id, id),
 FOREIGN KEY (site_id, kind, item_id) REFERENCES protected_items ON DELETE CASCADE
);
CREATE INDEX share_links_item ON share_links(site_id, kind, item_id);
