-- Inventory: items and their variants, stock movements, balances kept only
-- by a trigger (the balance is always the sum of the movements and never a
-- loose edited number), fair kits derived from the movements, and the item
-- and variant links on ledger entries. Store reservations come with the
-- store phase.

CREATE TABLE inventory_items (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
 sku text NOT NULL DEFAULT '' CHECK (length(sku) <= 60),
 -- Links to a product page and a library artwork. No foreign keys: every
 -- draft save deletes and re-inserts pages and artworks (see 0015), so a
 -- trigger checks them on write and a deferred trigger clears them when the
 -- page or artwork is really gone.
 page_id uuid,
 art_id uuid,
 low_stock_at integer CHECK (low_stock_at IS NULL OR low_stock_at BETWEEN 0 AND 100000),
 stock_visibility text NOT NULL DEFAULT 'hidden' CHECK (stock_visibility IN ('hidden','badge','exact')),
 notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 1000),
 archived_at timestamptz,
 version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id)
);
CREATE UNIQUE INDEX inventory_items_sku ON inventory_items (site_id, lower(sku)) WHERE sku <> '';
CREATE INDEX inventory_items_page ON inventory_items (site_id, page_id) WHERE page_id IS NOT NULL;
CREATE INDEX inventory_items_art ON inventory_items (site_id, art_id) WHERE art_id IS NOT NULL;

CREATE FUNCTION inventory_item_links_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.page_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM creative_pages WHERE site_id = NEW.site_id AND page_id = NEW.page_id AND kind = 'product') THEN
   RAISE EXCEPTION 'product page % does not belong to site %', NEW.page_id, NEW.site_id USING ERRCODE = 'foreign_key_violation';
 END IF;
 IF NEW.art_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM artworks WHERE site_id = NEW.site_id AND id = NEW.art_id) THEN
   RAISE EXCEPTION 'artwork % does not belong to site %', NEW.art_id, NEW.site_id USING ERRCODE = 'foreign_key_violation';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER inventory_item_links_check BEFORE INSERT OR UPDATE OF site_id, page_id, art_id ON inventory_items
 FOR EACH ROW EXECUTE FUNCTION inventory_item_links_check();

CREATE FUNCTION inventory_item_page_prune() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE inventory_items i SET page_id = NULL
  WHERE i.site_id = OLD.site_id AND i.page_id = OLD.page_id
    AND NOT EXISTS (SELECT 1 FROM creative_pages p WHERE p.site_id = OLD.site_id AND p.page_id = OLD.page_id AND p.kind = 'product');
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER inventory_item_page_prune AFTER DELETE ON creative_pages
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_item_page_prune();

CREATE FUNCTION inventory_item_art_prune() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE inventory_items i SET art_id = NULL
  WHERE i.site_id = OLD.site_id AND i.art_id = OLD.id
    AND NOT EXISTS (SELECT 1 FROM artworks a WHERE a.site_id = OLD.site_id AND a.id = OLD.id);
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER inventory_item_art_prune AFTER DELETE ON artworks
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_item_art_prune();

-- Every item has at least one variant (the default one, with no options).
-- Digital products use tracked = false and never move stock.
CREATE TABLE inventory_variants (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 item_id uuid NOT NULL,
 options jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(options) = 'object'),
 sku text NOT NULL DEFAULT '' CHECK (length(sku) <= 60),
 cost_cents integer CHECK (cost_cents IS NULL OR cost_cents BETWEEN 0 AND 100000000),
 price_cents integer CHECK (price_cents IS NULL OR price_cents BETWEEN 0 AND 100000000),
 tracked boolean NOT NULL DEFAULT true,
 position integer NOT NULL DEFAULT 0 CHECK (position >= 0),
 archived_at timestamptz,
 version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id),
 FOREIGN KEY (site_id, item_id) REFERENCES inventory_items ON DELETE CASCADE
);
CREATE INDEX inventory_variants_item ON inventory_variants (site_id, item_id, position);
CREATE UNIQUE INDEX inventory_variants_sku ON inventory_variants (site_id, lower(sku)) WHERE sku <> '';

-- Units at home (stock), held for store orders (reserved, phase 7) and out
-- in a fair kit (away). Available online = stock - reserved.
CREATE TABLE inventory_balances (
 site_id uuid NOT NULL,
 variant_id uuid NOT NULL,
 stock integer NOT NULL DEFAULT 0,
 reserved integer NOT NULL DEFAULT 0,
 away integer NOT NULL DEFAULT 0,
 PRIMARY KEY (site_id, variant_id),
 FOREIGN KEY (site_id, variant_id) REFERENCES inventory_variants ON DELETE CASCADE,
 CONSTRAINT inventory_balance_never_negative CHECK (stock >= 0 AND reserved >= 0 AND away >= 0 AND reserved <= stock)
);

CREATE FUNCTION inventory_variant_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO inventory_balances(site_id, variant_id) VALUES (NEW.site_id, NEW.id);
 RETURN NULL;
END $$;
CREATE TRIGGER inventory_variant_balance AFTER INSERT ON inventory_variants
 FOR EACH ROW EXECUTE FUNCTION inventory_variant_balance();

-- Append-only. The deltas follow from the kind (inventory/domain/movements.ts)
-- and this check makes the database agree. Quantities are positive except for
-- an adjustment, which can go either way.
CREATE TABLE inventory_movements (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 variant_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN
   ('receipt','manual_sale','store_sale','reserve','release','to_event','from_event','adjustment','loss','return')),
 quantity integer NOT NULL CHECK (quantity <> 0 AND abs(quantity) <= 100000),
 d_stock integer NOT NULL,
 d_reserved integer NOT NULL,
 d_away integer NOT NULL,
 event_id uuid,
 ledger_entry_id uuid,
 note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
 actor text NOT NULL DEFAULT 'user' CHECK (actor IN ('user','system')),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id),
 FOREIGN KEY (site_id, variant_id) REFERENCES inventory_variants,
 FOREIGN KEY (site_id, event_id) REFERENCES planner_events (site_id, id) ON DELETE SET NULL (event_id),
 FOREIGN KEY (site_id, ledger_entry_id) REFERENCES ledger_entries (site_id, id) ON DELETE SET NULL (ledger_entry_id),
 CONSTRAINT inventory_movement_deltas CHECK (CASE kind
   WHEN 'receipt'     THEN quantity > 0 AND d_stock = quantity  AND d_reserved = 0         AND d_away = 0
   WHEN 'manual_sale' THEN quantity > 0 AND d_stock = -quantity AND d_reserved = 0         AND d_away = 0
   WHEN 'store_sale'  THEN quantity > 0 AND d_stock = -quantity AND d_reserved = -quantity AND d_away = 0
   WHEN 'reserve'     THEN quantity > 0 AND d_stock = 0         AND d_reserved = quantity  AND d_away = 0
   WHEN 'release'     THEN quantity > 0 AND d_stock = 0         AND d_reserved = -quantity AND d_away = 0
   WHEN 'to_event'    THEN quantity > 0 AND d_stock = -quantity AND d_reserved = 0         AND d_away = quantity
   WHEN 'from_event'  THEN quantity > 0 AND d_stock = quantity  AND d_reserved = 0         AND d_away = -quantity
   WHEN 'adjustment'  THEN                  d_stock = quantity  AND d_reserved = 0         AND d_away = 0
   WHEN 'loss'        THEN quantity > 0 AND d_stock = -quantity AND d_reserved = 0         AND d_away = 0
   WHEN 'return'      THEN quantity > 0 AND d_stock = quantity  AND d_reserved = 0         AND d_away = 0
 END)
);
CREATE INDEX inventory_movements_variant ON inventory_movements (site_id, variant_id, created_at);
CREATE INDEX inventory_movements_event ON inventory_movements (site_id, event_id) WHERE event_id IS NOT NULL;
CREATE INDEX inventory_movements_entry ON inventory_movements (site_id, ledger_entry_id) WHERE ledger_entry_id IS NOT NULL;

-- The only writer of inventory_balances. A negative result fails the
-- balance check and the movement is rolled back with it.
CREATE FUNCTION inventory_apply_movement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE inventory_balances
    SET stock = stock + NEW.d_stock, reserved = reserved + NEW.d_reserved, away = away + NEW.d_away
  WHERE site_id = NEW.site_id AND variant_id = NEW.variant_id;
 RETURN NULL;
END $$;
CREATE TRIGGER inventory_apply_movement AFTER INSERT ON inventory_movements
 FOR EACH ROW EXECUTE FUNCTION inventory_apply_movement();

-- Nothing else may change a balance: an update that does not come from the
-- movement trigger above (trigger depth 1) is refused.
CREATE FUNCTION inventory_balance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF pg_trigger_depth() < 2 THEN
   RAISE EXCEPTION 'inventory balances change only through movements' USING ERRCODE = 'check_violation';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER inventory_balance_guard BEFORE UPDATE ON inventory_balances
 FOR EACH ROW EXECUTE FUNCTION inventory_balance_guard();

-- Movements are history: they cannot be edited or deleted, except when the
-- tenant goes away and when a deleted event or ledger entry clears its link.
CREATE FUNCTION inventory_movement_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM sites WHERE id = OLD.site_id) THEN
   RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
 END IF;
 IF TG_OP = 'UPDATE'
    AND (to_jsonb(NEW) - 'event_id' - 'ledger_entry_id') = (to_jsonb(OLD) - 'event_id' - 'ledger_entry_id')
    AND (NEW.event_id IS NOT DISTINCT FROM OLD.event_id OR NEW.event_id IS NULL)
    AND (NEW.ledger_entry_id IS NOT DISTINCT FROM OLD.ledger_entry_id OR NEW.ledger_entry_id IS NULL) THEN
   RETURN NEW;
 END IF;
 RAISE EXCEPTION 'inventory movements are append-only' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER inventory_movement_immutable BEFORE UPDATE OR DELETE ON inventory_movements
 FOR EACH ROW EXECUTE FUNCTION inventory_movement_immutable();

-- A variant or item with history cannot be deleted (archive it instead);
-- the movements' plain foreign key already refuses it. The tenant cascade
-- removes everything at once.

-- Fair kits per event and variant, derived from the movements.
CREATE VIEW event_kits AS
SELECT site_id, event_id, variant_id,
       coalesce(sum(quantity) FILTER (WHERE kind = 'to_event'), 0)::int AS sent,
       coalesce(sum(quantity) FILTER (WHERE kind = 'from_event'), 0)::int AS back,
       coalesce(sum(quantity) FILTER (WHERE kind = 'manual_sale'), 0)::int AS sold,
       coalesce(sum(quantity) FILTER (WHERE kind = 'loss'), 0)::int AS lost,
       coalesce(sum(d_away), 0)::int AS away
  FROM inventory_movements
 WHERE event_id IS NOT NULL
 GROUP BY site_id, event_id, variant_id;

-- Deleting an event with a kit still out brings the units home first, so
-- they are not stranded in "away" with no event to return them from.
CREATE FUNCTION inventory_event_kit_home() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM sites WHERE id = OLD.site_id) THEN
   RETURN OLD;
 END IF;
 INSERT INTO inventory_movements(site_id, variant_id, kind, quantity, d_stock, d_reserved, d_away, event_id, note, actor)
 SELECT OLD.site_id, m.variant_id, 'from_event', sum(m.d_away), sum(m.d_away), 0, -sum(m.d_away), OLD.id, 'event deleted', 'system'
   FROM inventory_movements m
  WHERE m.site_id = OLD.site_id AND m.event_id = OLD.id
  GROUP BY m.variant_id
 HAVING sum(m.d_away) > 0;
 RETURN OLD;
END $$;
CREATE TRIGGER inventory_event_kit_home BEFORE DELETE ON planner_events
 FOR EACH ROW EXECUTE FUNCTION inventory_event_kit_home();

-- Ledger entries can name the item and variant sold.
ALTER TABLE ledger_entries
 ADD COLUMN item_id uuid,
 ADD COLUMN variant_id uuid,
 -- Restrictive on purpose: an item or variant that was sold cannot be
 -- deleted (archive it). The tenant cascade still removes both sides.
 ADD FOREIGN KEY (site_id, item_id) REFERENCES inventory_items (site_id, id),
 ADD FOREIGN KEY (site_id, variant_id) REFERENCES inventory_variants (site_id, id);
CREATE INDEX ledger_entries_variant ON ledger_entries (site_id, variant_id) WHERE variant_id IS NOT NULL;
CREATE INDEX ledger_entries_item ON ledger_entries (site_id, item_id) WHERE item_id IS NOT NULL;

-- Store entries stay immutable; clearing a link to a deleted event, item or
-- variant is still allowed.
CREATE OR REPLACE FUNCTION ledger_store_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.source <> 'store' THEN
   RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM sites WHERE id = OLD.site_id) THEN
   RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
 END IF;
 IF TG_OP = 'UPDATE'
    AND (to_jsonb(NEW) - 'event_id' - 'item_id' - 'variant_id') = (to_jsonb(OLD) - 'event_id' - 'item_id' - 'variant_id')
    AND (NEW.event_id IS NOT DISTINCT FROM OLD.event_id OR NEW.event_id IS NULL)
    AND (NEW.item_id IS NOT DISTINCT FROM OLD.item_id OR NEW.item_id IS NULL)
    AND (NEW.variant_id IS NOT DISTINCT FROM OLD.variant_id OR NEW.variant_id IS NULL) THEN
   RETURN NEW;
 END IF;
 RAISE EXCEPTION 'store ledger entries are immutable' USING ERRCODE = 'check_violation';
END $$;
