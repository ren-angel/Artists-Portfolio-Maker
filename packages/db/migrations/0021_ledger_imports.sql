-- Spreadsheet imports into the ledger, the planner and the inventory: an
-- import is planned (target, source, mapping), its rows are staged and
-- validated by the server, previewed, and only then confirmed. Unconfirmed
-- imports expire. Saved mappings are a paid feature.

CREATE TABLE ledger_imports (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 target text NOT NULL CHECK (target IN ('entries','events','items')),
 source text NOT NULL CHECK (source IN ('csv','xlsx','notion')),
 file_name text NOT NULL DEFAULT '' CHECK (length(file_name) <= 200),
 mapping jsonb NOT NULL CHECK (jsonb_typeof(mapping) = 'object'),
 status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','staged','confirmed','expired')),
 expires_at timestamptz NOT NULL DEFAULT now() + interval '2 hours',
 rows_total integer NOT NULL CHECK (rows_total BETWEEN 1 AND 50000),
 rows_ok integer NOT NULL DEFAULT 0,
 rows_dup integer NOT NULL DEFAULT 0,
 rows_error integer NOT NULL DEFAULT 0,
 rows_imported integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 confirmed_at timestamptz,
 PRIMARY KEY (site_id, id)
);
CREATE INDEX ledger_imports_open ON ledger_imports (expires_at) WHERE status IN ('planned','staged');

CREATE TABLE ledger_import_rows (
 site_id uuid NOT NULL,
 import_id uuid NOT NULL,
 row_no integer NOT NULL CHECK (row_no >= 1),
 -- The mapped cells as text (field -> raw value) and, once valid, the
 -- parsed record the confirm step writes.
 data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
 parsed jsonb,
 hash text,
 outcome text NOT NULL CHECK (outcome IN ('ok','dup','error','imported')),
 error text CHECK (error IS NULL OR length(error) <= 120),
 -- Optional cells that were left out (wrong kind of value), by field.
 warnings jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(warnings) = 'array'),
 PRIMARY KEY (site_id, import_id, row_no),
 FOREIGN KEY (site_id, import_id) REFERENCES ledger_imports ON DELETE CASCADE
);
CREATE INDEX ledger_import_rows_hash ON ledger_import_rows (site_id, import_id, hash);

-- Imported entries point back at their import.
ALTER TABLE ledger_entries
 ADD FOREIGN KEY (site_id, import_id) REFERENCES ledger_imports (site_id, id) ON DELETE SET NULL (import_id);
CREATE INDEX ledger_entries_import ON ledger_entries (site_id, import_id) WHERE import_id IS NOT NULL;

CREATE TABLE ledger_mappings (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
 target text NOT NULL CHECK (target IN ('entries','events','items')),
 mapping jsonb NOT NULL CHECK (jsonb_typeof(mapping) = 'object'),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id),
 UNIQUE (site_id, target, name)
);
