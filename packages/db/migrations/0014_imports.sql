-- Folder and ZIP imports. Each accepted file goes through the normal upload
-- pipeline and is recorded against its import. Committing turns the files
-- into a draft gallery or project; aborting or expiring removes them.
CREATE TABLE imports (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK (kind IN ('gallery','project')),
 title text NOT NULL,
 status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','committed','aborted')),
 planned integer NOT NULL CHECK (planned BETWEEN 1 AND 200),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now() + interval '2 hours',
 PRIMARY KEY (site_id, id)
);
CREATE INDEX imports_open ON imports(expires_at) WHERE status = 'open';
CREATE TABLE import_items (
 site_id uuid NOT NULL,
 import_id uuid NOT NULL,
 art_id uuid NOT NULL,
 position integer NOT NULL,
 PRIMARY KEY (site_id, import_id, art_id),
 FOREIGN KEY (site_id, import_id) REFERENCES imports ON DELETE CASCADE
);
