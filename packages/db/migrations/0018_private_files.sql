-- Private files (media): objects that are never served publicly, such as
-- metric screenshots attached to the ledger. Counted in storage usage.
-- Objects live at private/<namespace>/<site>/<id>; deleting the row queues
-- the object for the garbage collector.

CREATE TABLE private_files (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 namespace text NOT NULL CHECK (namespace IN ('ledger','product')),
 bytes bigint NOT NULL CHECK (bytes > 0),
 mime text NOT NULL CHECK (length(mime) BETWEEN 1 AND 100),
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id)
);

CREATE FUNCTION queue_private_file_gc() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO garbage(object_key) VALUES ('private/'||OLD.namespace||'/'||OLD.site_id||'/'||OLD.id) ON CONFLICT DO NOTHING;
 RETURN OLD;
END $$;
CREATE TRIGGER delete_private_file AFTER DELETE ON private_files FOR EACH ROW EXECUTE FUNCTION queue_private_file_gc();
