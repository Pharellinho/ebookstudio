-- Monthly credits.
--
-- One paid plan, "pro", sold in six tiers that differ only by the number of
-- credits granted each paid cycle (300 … 2000). Credits do not roll over: a
-- new paid cycle RESETS the balance to the tier's allowance. Every movement
-- is a row in credit_ledger with a unique op_key, so the same Stripe event,
-- a double click or a retried request can never move credits twice.
--
-- Same posture as the other tables: the app talks to the database with the
-- service role; anon and authenticated get nothing.

-- 1. The plan is "free" or "pro". There were no paying accounts when this
--    was written; any legacy paid value is carried over as "pro".
alter table public.profiles drop constraint if exists profiles_plan_check;
update public.profiles set plan = 'pro' where plan in ('studio', 'studio_plus');
alter table public.profiles
  add constraint profiles_plan_check check (plan in ('free', 'pro'));

alter table public.profiles
  -- Credits granted per paid cycle by the current tier; null on free.
  add column if not exists credits_tier integer,
  add column if not exists credits_balance integer not null default 0,
  -- The free book is a one-time right: deleting it does not give it back.
  add column if not exists free_book_used boolean not null default false,
  -- The request that claimed it (see claim_free_book), and when.
  add column if not exists free_book_request text,
  add column if not exists free_book_claimed_at timestamptz;

alter table public.profiles drop constraint if exists profiles_credits_balance_check;
alter table public.profiles
  add constraint profiles_credits_balance_check check (credits_balance >= 0);

-- Accounts that already wrote an ebook have used their free book.
update public.profiles p
set free_book_used = true
where exists (
  select 1 from public.books b
  where b.user_id = p.id and b.format_slug <> 'coloring-book'
);

-- 2. Which request created a book (double click → one book), and what it cost.
alter table public.books
  add column if not exists request_id text,
  add column if not exists credit_op text,
  add column if not exists credits_charged integer not null default 0;

create unique index if not exists books_user_request_idx
  on public.books (user_id, request_id)
  where request_id is not null;

-- 3. The ledger.
create table if not exists public.credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.profiles (id) on delete cascade,
  delta integer not null,
  balance_after integer not null,
  reason text not null,
  op_key text not null unique,
  meta jsonb,
  created_at timestamptz not null default now()
);

create index if not exists credit_ledger_user_idx
  on public.credit_ledger (user_id, created_at desc);

alter table public.credit_ledger enable row level security;
revoke all on public.credit_ledger from anon, authenticated;

-- 4. Stripe events already handled, so a redelivered event is a no-op.
create table if not exists public.stripe_events (
  id text primary key,
  type text not null,
  processed_at timestamptz not null default now()
);

alter table public.stripe_events enable row level security;
revoke all on public.stripe_events from anon, authenticated;

-- 5. Moving credits. Each function locks the profile row, so two requests
--    for the same account run one after the other, and checks op_key first,
--    so a replay returns the earlier outcome instead of moving credits again.

-- Spend: refused (ok = false) when the balance is too low.
create or replace function public.spend_credits(
  p_user text,
  p_amount integer,
  p_op text,
  p_reason text,
  p_meta jsonb default null
) returns table (ok boolean, balance integer, replayed boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
begin
  if p_amount < 0 then
    raise exception 'spend_credits: negative amount';
  end if;

  select credits_balance into v_balance
  from public.profiles where id = p_user for update;
  if not found then
    raise exception 'spend_credits: no profile %', p_user;
  end if;

  -- A spend that was refunded is spent for good: replaying it must not
  -- hand out the book again for free. The caller needs a new op.
  if exists (select 1 from public.credit_ledger where op_key = 'refund:' || p_op) then
    return query select false, v_balance, true;
    return;
  end if;

  if exists (select 1 from public.credit_ledger where op_key = p_op) then
    return query select true, v_balance, true;
    return;
  end if;

  if v_balance < p_amount then
    return query select false, v_balance, false;
    return;
  end if;

  update public.profiles
  set credits_balance = v_balance - p_amount, updated_at = now()
  where id = p_user;

  insert into public.credit_ledger (user_id, delta, balance_after, reason, op_key, meta)
  values (p_user, -p_amount, v_balance - p_amount, p_reason, p_op, p_meta);

  return query select true, v_balance - p_amount, false;
end;
$$;

-- Give back what an earlier spend took. Returns the number of credits given
-- back (0 when nothing was). Idempotent: refunding twice, or refunding a
-- spend that never happened, gives nothing.
create or replace function public.refund_credits(
  p_user text,
  p_op text,
  p_reason text default 'refund'
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_spent integer;
  v_spent_at timestamptz;
  v_balance integer;
begin
  select credits_balance into v_balance
  from public.profiles where id = p_user for update;
  if not found then
    return 0;
  end if;

  select -delta, created_at into v_spent, v_spent_at
  from public.credit_ledger
  where op_key = p_op and user_id = p_user and delta < 0;
  if v_spent is null or v_spent = 0 then
    return 0;
  end if;

  if exists (select 1 from public.credit_ledger where op_key = 'refund:' || p_op) then
    return 0;
  end if;

  -- The balance was reset since that spend (a new cycle, the end of the
  -- plan, a refund of the payment): those credits expired with their
  -- cycle. Record a zero refund so the call stays idempotent.
  if exists (
    select 1 from public.credit_ledger
    where user_id = p_user and created_at > v_spent_at
      and reason in ('first_cycle', 'cycle_renewal', 'renewal_unpaid', 'subscription_ended', 'payment_refunded', 'payment_disputed')
  ) then
    insert into public.credit_ledger (user_id, delta, balance_after, reason, op_key)
    values (p_user, 0, v_balance, 'refund_expired', 'refund:' || p_op);
    return 0;
  end if;

  update public.profiles
  set credits_balance = v_balance + v_spent, updated_at = now()
  where id = p_user;

  insert into public.credit_ledger (user_id, delta, balance_after, reason, op_key)
  values (p_user, v_spent, v_balance + v_spent, p_reason, 'refund:' || p_op);

  return v_spent;
end;
$$;

-- Set the balance to an exact value (a new paid cycle: the allowance; the
-- end of a subscription: 0). The ledger row records the difference.
create or replace function public.set_credits(
  p_user text,
  p_balance integer,
  p_op text,
  p_reason text,
  p_meta jsonb default null
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
begin
  if p_balance < 0 then
    raise exception 'set_credits: negative balance';
  end if;

  select credits_balance into v_balance
  from public.profiles where id = p_user for update;
  if not found then
    raise exception 'set_credits: no profile %', p_user;
  end if;

  if exists (select 1 from public.credit_ledger where op_key = p_op) then
    return v_balance;
  end if;

  -- "This renewal is unpaid" arriving after that same renewal was paid
  -- (events out of order) must not wipe the credits it bought.
  if p_op like 'unpaid:%'
     and exists (select 1 from public.credit_ledger where op_key = 'invoice:' || substr(p_op, 8)) then
    return v_balance;
  end if;

  update public.profiles
  set credits_balance = p_balance, updated_at = now()
  where id = p_user;

  insert into public.credit_ledger (user_id, delta, balance_after, reason, op_key, meta)
  values (p_user, p_balance - v_balance, p_balance, p_reason, p_op, p_meta);

  return p_balance;
end;
$$;

-- Add (or, with a negative amount, remove down to zero) a number of credits:
-- the difference granted by a mid-cycle upgrade, or a refunded payment.
create or replace function public.adjust_credits(
  p_user text,
  p_amount integer,
  p_op text,
  p_reason text,
  p_meta jsonb default null
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
  v_next integer;
begin
  select credits_balance into v_balance
  from public.profiles where id = p_user for update;
  if not found then
    raise exception 'adjust_credits: no profile %', p_user;
  end if;

  if exists (select 1 from public.credit_ledger where op_key = p_op) then
    return v_balance;
  end if;

  v_next := greatest(v_balance + p_amount, 0);

  update public.profiles
  set credits_balance = v_next, updated_at = now()
  where id = p_user;

  insert into public.credit_ledger (user_id, delta, balance_after, reason, op_key, meta)
  values (p_user, v_next - v_balance, v_next, p_reason, p_op, p_meta);

  return v_next;
end;
$$;

-- Claim the one free book. Answers:
--   'claimed' — this request took it now;
--   'held'    — the same request already took it (a twin: double click,
--               retry) and its book is being made or was made;
--   'used'    — the free book went to another request, ever.
-- Only the 'claimed' request may give it back, and only if no book exists.
create or replace function public.claim_free_book(p_user text, p_request text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used boolean;
  v_request text;
begin
  select free_book_used, free_book_request into v_used, v_request
  from public.profiles where id = p_user for update;
  if not found then
    return 'used';
  end if;
  if not v_used then
    update public.profiles
    set free_book_used = true, free_book_request = p_request, free_book_claimed_at = now(), updated_at = now()
    where id = p_user;
    return 'claimed';
  end if;
  if v_request = p_request then
    return 'held';
  end if;
  return 'used';
end;
$$;

-- Give the free book back, only to the request that took it, and only while
-- no book carries that request (its book could not be created at all).
create or replace function public.release_free_book(p_user text, p_request text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.profiles
  set free_book_used = false, free_book_request = null, updated_at = now()
  where id = p_user
    and free_book_request = p_request
    and not exists (
      select 1 from public.books b where b.user_id = p_user and b.request_id = p_request
    );
$$;

revoke all on function public.spend_credits(text, integer, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.refund_credits(text, text, text) from public, anon, authenticated;
revoke all on function public.set_credits(text, integer, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.adjust_credits(text, integer, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.claim_free_book(text, text) from public, anon, authenticated;

grant execute on function public.spend_credits(text, integer, text, text, jsonb) to service_role;
grant execute on function public.refund_credits(text, text, text) to service_role;
grant execute on function public.set_credits(text, integer, text, text, jsonb) to service_role;
grant execute on function public.adjust_credits(text, integer, text, text, jsonb) to service_role;
grant execute on function public.claim_free_book(text, text) to service_role;
revoke all on function public.release_free_book(text, text) from public, anon, authenticated;
grant execute on function public.release_free_book(text, text) to service_role;
