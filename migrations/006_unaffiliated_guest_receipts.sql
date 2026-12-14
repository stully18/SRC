BEGIN;

ALTER TABLE public.production_transactions
  ADD COLUMN unaffiliated_guest boolean NOT NULL DEFAULT false,
  DROP CONSTRAINT manual_receipt_requires_member,
  ADD CONSTRAINT manual_receipt_requires_member CHECK (
    report_date IS NOT NULL OR member_number IS NOT NULL OR unaffiliated_guest
  );

COMMIT;
