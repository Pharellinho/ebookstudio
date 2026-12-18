-- profiles.email is no longer unique.
--
-- A person who deletes their account and signs up again with the same
-- address gets a new Clerk id. With a unique email, their old row kept the
-- address and the new profile could not be created: they were locked out of
-- the studio ("We couldn't open your studio"), as happened on 14 Dec 2026.
-- Nothing in the app needs the address to be unique (rows are found by their
-- Clerk id, Stripe customers by their customer id), so each Clerk account
-- now simply gets its own row. No row ever changes hands, so no one can end
-- up with another account's books, credits or subscription.
--
-- The app stores emails lowercased, so a plain index serves its lookups.

drop index if exists public.profiles_email_idx;
create index if not exists profiles_email_lookup_idx on public.profiles (email);
