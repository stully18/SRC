BEGIN;

CREATE TABLE public.dpr_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  report_date date NOT NULL,
  member_number text NOT NULL CHECK (btrim(member_number) <> ''),
  first_name text NOT NULL,
  last_name text NOT NULL,
  membership_type text NOT NULL,
  rep_initials text NOT NULL CHECK (rep_initials ~ '^[A-Z]{1,8}$'),
  payment_method text NOT NULL CHECK (btrim(payment_method) <> ''),
  amount_cents integer NOT NULL,
  receipt_id bigint REFERENCES public.production_transactions(id) ON DELETE SET NULL,
  source_document text,
  source_row text,
  imported_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ((source_document IS NULL) = (source_row IS NULL)),
  UNIQUE (source_document, source_row)
);

CREATE INDEX dpr_entries_report_date_idx ON public.dpr_entries (report_date);
CREATE INDEX dpr_entries_member_date_idx ON public.dpr_entries (member_number, report_date);
CREATE INDEX dpr_entries_receipt_idx ON public.dpr_entries (receipt_id) WHERE receipt_id IS NOT NULL;

COMMIT;
