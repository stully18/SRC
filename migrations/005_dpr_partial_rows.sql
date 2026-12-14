BEGIN;
ALTER TABLE public.dpr_entries
  ALTER COLUMN first_name DROP NOT NULL,
  ALTER COLUMN last_name DROP NOT NULL,
  ALTER COLUMN membership_type DROP NOT NULL,
  ALTER COLUMN payment_method DROP NOT NULL,
  ALTER COLUMN rep_initials DROP NOT NULL,
  ALTER COLUMN amount_cents DROP NOT NULL;
ALTER TABLE public.production_transactions
  ALTER COLUMN rep_initials DROP NOT NULL,
  ADD CONSTRAINT manual_receipt_requires_rep CHECK (
    report_date IS NOT NULL OR rep_initials IS NOT NULL
  );
COMMIT;
