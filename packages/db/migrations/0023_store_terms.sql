-- Store terms (phase 8, docs/BUSINESS-TOOLS-PLAN.md §6.1 and
-- docs/STORE-PAYMENTS.md). Manual orders need the seller terms accepted and
-- a contact the buyer can reach for questions, cancellation, withdrawal and
-- refunds. Each order keeps the version of the buyer terms shown at checkout.
-- The texts themselves are drafts pending legal review.

-- Version of the seller terms the site owner accepted (null: never), and
-- when. A newer version is asked for on the next save in manual mode.
ALTER TABLE store_settings
 ADD COLUMN terms_version_accepted text CHECK (terms_version_accepted IS NULL OR length(terms_version_accepted) BETWEEN 1 AND 40),
 ADD COLUMN terms_accepted_at timestamptz,
 ADD COLUMN contact_email text NOT NULL DEFAULT '' CHECK (length(contact_email) <= 254),
 -- Free text: legal name, CPF or CNPJ, address, as the seller's case requires.
 ADD COLUMN seller_info text NOT NULL DEFAULT '' CHECK (length(seller_info) <= 300),
 ADD CHECK ((terms_version_accepted IS NULL) = (terms_accepted_at IS NULL));

-- Version of the buyer terms accepted with the order (null on older orders).
ALTER TABLE orders
 ADD COLUMN terms_version text CHECK (terms_version IS NULL OR length(terms_version) BETWEEN 1 AND 40);
