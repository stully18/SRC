BEGIN;
ALTER TABLE public.dpr_entries ALTER COLUMN member_number DROP NOT NULL;
ALTER TABLE public.production_transactions
  ALTER COLUMN member_number DROP NOT NULL,
  ADD CONSTRAINT manual_receipt_requires_member CHECK (
    report_date IS NOT NULL OR member_number IS NOT NULL
  );
COMMIT;
