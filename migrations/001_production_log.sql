BEGIN;

CREATE TABLE IF NOT EXISTS production_transactions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_number text NOT NULL CHECK (member_number = btrim(member_number) AND member_number <> ''),
  rep_initials text NOT NULL CHECK (rep_initials ~ '^[A-Z]{1,8}$'),
  card_brand text NOT NULL CHECK (card_brand IN ('Visa', 'Mastercard', 'American Express', 'Discover', 'Other')),
  card_last_four text NOT NULL CHECK (card_last_four ~ '^[0-9]{4}$'),
  batch_number text NOT NULL CHECK (btrim(batch_number) <> ''),
  sequence_number text NOT NULL CHECK (btrim(sequence_number) <> ''),
  invoice_number text NOT NULL CHECK (btrim(invoice_number) <> ''),
  sale_amount_cents integer NOT NULL CHECK (sale_amount_cents > 0),
  transaction_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  entered_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS production_transactions_date_idx
  ON production_transactions (transaction_at DESC);
CREATE INDEX IF NOT EXISTS production_transactions_member_date_idx
  ON production_transactions (member_number, transaction_at DESC);

COMMIT;
