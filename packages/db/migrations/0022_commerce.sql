-- Store (phase 7, docs/BUSINESS-TOOLS-PLAN.md §2 and §6.1). Manual orders
-- only: the buyer pays the artist directly and the artist confirms. Nothing
-- here holds a payment provider id or fee; integrated payments are a future
-- plan (§6.2). Money is integer minor units with the currency on each order.

-- Download grants (C5): one row per issued link, from the artist (manual,
-- the newest revokes older ones for that product) or from a paid order item.
CREATE TABLE download_grants (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 page_id uuid NOT NULL,
 order_item_id uuid,
 token_digest text NOT NULL UNIQUE,
 expires_at timestamptz NOT NULL,
 max_uses integer NOT NULL DEFAULT 3 CHECK (max_uses BETWEEN 1 AND 100),
 uses integer NOT NULL DEFAULT 0 CHECK (uses >= 0),
 revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id),
 CHECK (uses <= max_uses)
);
CREATE INDEX download_grants_page ON download_grants (site_id, page_id) WHERE revoked_at IS NULL;

-- The live manual grant moves over; the old single-grant columns go.
INSERT INTO download_grants(site_id, page_id, token_digest, expires_at, max_uses)
 SELECT site_id, page_id, grant_digest, grant_expires, 100 FROM product_assets
 WHERE grant_digest IS NOT NULL AND grant_expires > now();
ALTER TABLE product_assets DROP COLUMN grant_digest, DROP COLUMN grant_expires;

-- A product sold through the artist's own store (cart and manual order).
ALTER TABLE digital_products ADD COLUMN orders boolean;

CREATE TABLE store_settings (
 site_id uuid PRIMARY KEY REFERENCES sites ON DELETE CASCADE,
 mode text NOT NULL DEFAULT 'showcase' CHECK (mode IN ('showcase','manual')),
 -- Only BRL for now; the list grows when other currencies are supported.
 currency char(3) NOT NULL DEFAULT 'BRL' CHECK (currency IN ('BRL')),
 pending_hours integer NOT NULL DEFAULT 24 CHECK (pending_hours BETWEEN 1 AND 72),
 instructions text NOT NULL DEFAULT '' CHECK (length(instructions) <= 1000),
 pix_key text NOT NULL DEFAULT '' CHECK (length(pix_key) <= 140),
 whatsapp text NOT NULL DEFAULT '' CHECK (whatsapp = '' OR whatsapp ~ '^[0-9]{10,15}$'),
 refund_policy text NOT NULL DEFAULT '' CHECK (length(refund_policy) <= 2000),
 shipping jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(shipping) = 'object'),
 -- Order numbers are sequential per site; placing an order locks this row.
 last_number integer NOT NULL DEFAULT 0 CHECK (last_number >= 0),
 version integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE coupons (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 code text NOT NULL CHECK (code ~ '^[A-Za-z0-9_-]{3,30}$'),
 percent_bps integer CHECK (percent_bps BETWEEN 100 AND 10000),
 amount_cents integer CHECK (amount_cents BETWEEN 1 AND 10000000),
 max_uses integer CHECK (max_uses IS NULL OR max_uses >= 1),
 uses integer NOT NULL DEFAULT 0 CHECK (uses >= 0),
 expires_on date,
 archived_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id),
 CHECK ((percent_bps IS NULL) <> (amount_cents IS NULL)),
 CHECK (max_uses IS NULL OR uses <= max_uses)
);
CREATE UNIQUE INDEX coupons_code ON coupons (site_id, lower(code)) WHERE archived_at IS NULL;

CREATE TABLE orders (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 number integer NOT NULL CHECK (number > 0),
 -- 'integrated' joins this list with the future payment provider.
 mode text NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual')),
 payment_state text NOT NULL DEFAULT 'awaiting'
   CHECK (payment_state IN ('awaiting','paid','expired','canceled','refunded','partially_refunded')),
 fulfillment_state text NOT NULL DEFAULT 'unfulfilled'
   CHECK (fulfillment_state IN ('unfulfilled','preparing','shipped','delivered','picked_up','canceled')),
 -- Stock held for the order: held until paid (consumed) or let go (released).
 stock_state text NOT NULL DEFAULT 'none' CHECK (stock_state IN ('none','held','consumed','released')),
 buyer_name text NOT NULL CHECK (length(buyer_name) <= 120),
 buyer_email text NOT NULL CHECK (length(buyer_email) <= 254),
 buyer_phone text NOT NULL DEFAULT '' CHECK (length(buyer_phone) <= 30),
 ship_to jsonb CHECK (ship_to IS NULL OR jsonb_typeof(ship_to) = 'object'),
 shipping_method text NOT NULL CHECK (shipping_method IN ('none','pickup','ship')),
 shipping_cents integer NOT NULL DEFAULT 0 CHECK (shipping_cents >= 0),
 subtotal_cents integer NOT NULL CHECK (subtotal_cents >= 0),
 discount_cents integer NOT NULL DEFAULT 0 CHECK (discount_cents >= 0 AND discount_cents <= subtotal_cents),
 total_cents integer NOT NULL CHECK (total_cents >= 0),
 refunded_cents integer NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0),
 currency char(3) NOT NULL CHECK (currency IN ('BRL')),
 coupon_code text NOT NULL DEFAULT '',
 method text CHECK (method IS NULL OR method IN ('pix_direct','whatsapp','other')),
 -- Copied at order time: what the buyer agreed to and where to pick up.
 pickup_note text NOT NULL DEFAULT '',
 refund_policy text NOT NULL DEFAULT '',
 access_digest text NOT NULL UNIQUE,
 oversold boolean NOT NULL DEFAULT false,
 expires_at timestamptz,
 paid_at timestamptz,
 paid_on date,
 tracking_code text NOT NULL DEFAULT '' CHECK (length(tracking_code) <= 60),
 tracking_url text NOT NULL DEFAULT '' CHECK (length(tracking_url) <= 500),
 shipped_at timestamptz,
 delivered_at timestamptz,
 anonymized_at timestamptz,
 version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id),
 UNIQUE (site_id, number),
 CHECK (total_cents = subtotal_cents - discount_cents + shipping_cents),
 CHECK (refunded_cents <= total_cents),
 CHECK ((shipping_method = 'ship') = (ship_to IS NOT NULL) OR anonymized_at IS NOT NULL OR delivered_at IS NOT NULL)
);
CREATE INDEX orders_state ON orders (site_id, payment_state, created_at DESC);
CREATE INDEX orders_due ON orders (expires_at) WHERE payment_state = 'awaiting';
CREATE INDEX orders_email ON orders (site_id, lower(buyer_email)) WHERE payment_state = 'awaiting';

CREATE TABLE order_items (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 order_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 page_id uuid NOT NULL,
 -- No FK to the variant: the item keeps its title and price even if the
 -- variant is archived; the inventory movements carry the real link.
 variant_id uuid,
 title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
 unit_cents integer NOT NULL CHECK (unit_cents >= 0),
 quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 100),
 digital boolean NOT NULL DEFAULT false,
 tracked boolean NOT NULL DEFAULT false,
 refunded_cents integer NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0),
 restocked integer NOT NULL DEFAULT 0 CHECK (restocked >= 0 AND restocked <= quantity),
 PRIMARY KEY (site_id, id),
 FOREIGN KEY (site_id, order_id) REFERENCES orders ON DELETE CASCADE,
 CHECK (refunded_cents <= unit_cents * quantity)
);
CREATE INDEX order_items_order ON order_items (site_id, order_id);
ALTER TABLE download_grants ADD FOREIGN KEY (site_id, order_item_id) REFERENCES order_items (site_id, id) ON DELETE CASCADE;

CREATE TABLE order_log (
 site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
 order_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 field text NOT NULL CHECK (length(field) <= 40),
 from_value text NOT NULL DEFAULT '',
 to_value text NOT NULL DEFAULT '',
 actor text NOT NULL CHECK (actor IN ('buyer','artist','system','operator')),
 reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 300),
 at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (site_id, id),
 FOREIGN KEY (site_id, order_id) REFERENCES orders ON DELETE CASCADE
);
CREATE INDEX order_log_order ON order_log (site_id, order_id, at);

-- Store stock movements point at their order; held, sold and released units
-- per order are sums over these rows. Orders are only deleted with the
-- tenant, so the plain (restrictive) key never blocks anything else.
ALTER TABLE inventory_movements ADD COLUMN order_id uuid;
ALTER TABLE inventory_movements ADD FOREIGN KEY (site_id, order_id) REFERENCES orders (site_id, id);
CREATE INDEX inventory_movements_order ON inventory_movements (site_id, order_id) WHERE order_id IS NOT NULL;
