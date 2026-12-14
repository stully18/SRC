BEGIN;
ALTER TABLE public.production_transactions
  ADD COLUMN report_date date,
  ADD COLUMN dpr_source_row text,
  ALTER COLUMN transaction_at DROP NOT NULL,
  ALTER COLUMN card_last_four DROP NOT NULL,
  ALTER COLUMN batch_number DROP NOT NULL,
  ALTER COLUMN sequence_number DROP NOT NULL,
  ALTER COLUMN invoice_number DROP NOT NULL,
  ADD CONSTRAINT receipt_details_by_source CHECK (
    (report_date IS NULL AND dpr_source_row IS NULL AND transaction_at IS NOT NULL
      AND card_last_four IS NOT NULL AND batch_number IS NOT NULL
      AND sequence_number IS NOT NULL AND invoice_number IS NOT NULL)
    OR (report_date IS NOT NULL AND dpr_source_row IS NOT NULL)
  ),
  ADD UNIQUE (report_date, dpr_source_row);

CREATE INDEX production_transactions_report_date_idx
  ON public.production_transactions (report_date) WHERE report_date IS NOT NULL;
COMMIT;
