-- Which generation run is writing a book. The status says a book is being
-- written; run_id says by which request, so a run that was stopped (or that
-- a newer run took over) can no longer write into the book or put it back
-- to draft. A value "cancel:<attempt>" marks a run stopped before it began.
-- Nullable, no default: the code falls back to status-only checks when the
-- column is absent, and a null run_id means "no run holds this book".

alter table public.books
  add column if not exists run_id text;
