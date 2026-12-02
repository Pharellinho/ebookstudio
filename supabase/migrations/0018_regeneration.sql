-- Paid regeneration (Pro): a whole book, or a single chapter, written again
-- from the same outline and paid in credits.
--
-- Every debit and every refund goes through spend_credits / refund_credits
-- (migration 0016), called from INSIDE the functions below, so checking the
-- book, taking the credits and arming the book (or putting it back and
-- refunding) happen in one transaction: never one without the other. The op
-- keys are unique in credit_ledger, so a double click, a retry or a replay
-- can never start a second paid run.
--
-- Op keys:
--   regen:<bookId>:<requestId>                 a whole-book regeneration
--   rewrite:<bookId>:<chapterId>:<requestId>   a single-chapter regeneration
--
-- Lock order is always profile, then book, then chapters.
--
-- Same posture as the other tables: the app talks to the database with the
-- service role; anon and authenticated get nothing.

alter table public.chapters
  add column if not exists previous_body text,             -- text a "Switch back" restores; null = none
  add column if not exists regen_backup text,              -- snapshot taken by a whole-book regeneration; null outside one
  add column if not exists rewrite_op text,                -- last chapter-regeneration op on this chapter
  add column if not exists rewrite_started_at timestamptz; -- non-null while a chapter regeneration holds it (expires after 6 min)

alter table public.books
  add column if not exists regen_op text,                  -- non-null while a whole-book regeneration is in progress
  add column if not exists regen_started boolean not null default false; -- a generate call has claimed this regeneration

-- Settles a chapter rewrite: clears a lock still held by p_op and refunds it.
-- Refunds ONLY when this call is the one that cleared a held lock, so a
-- rewrite whose new text was saved (lock already null) is never refunded.
create or replace function public.fail_chapter_rewrite(p_user text, p_chapter uuid, p_op text, p_reason text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows integer;
begin
  perform 1 from public.profiles where id = p_user for update;
  update public.chapters set rewrite_started_at = null
   where id = p_chapter and rewrite_op = p_op and rewrite_started_at is not null;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return 0;
  end if;
  return public.refund_credits(p_user, p_op, p_reason);
end;
$$;

-- Start a whole-book regeneration: checks, then spend, then arm, in one transaction.
-- outcome: 'armed' | 'held' (this op already armed it) | 'spent' (op already used: new requestId needed)
--        | 'busy' | 'empty' | 'insufficient' | 'not_found'
create or replace function public.start_book_regeneration(
  p_book uuid,
  p_user text,
  p_op text,
  p_amount integer,
  p_meta jsonb
) returns table (outcome text, balance integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
  v_status text;
  v_regen text;
  r record;
  c record;
begin
  select credits_balance into v_balance from public.profiles where id = p_user for update;  -- profile first, always
  if not found then
    return query select 'not_found'::text, 0;
    return;
  end if;
  select b.status, b.regen_op into v_status, v_regen
    from public.books b where b.id = p_book and b.user_id = p_user for update;
  if not found then
    return query select 'not_found'::text, v_balance;
    return;
  end if;
  if v_regen = p_op then
    return query select 'held'::text, v_balance;
    return;
  end if;
  if exists (select 1 from public.credit_ledger where op_key in (p_op, 'refund:' || p_op)) then
    return query select 'spent'::text, v_balance;
    return;
  end if;
  if v_status <> 'ready' or v_regen is not null then
    return query select 'busy'::text, v_balance;
    return;
  end if;
  perform 1 from public.chapters where book_id = p_book for update;           -- lock the rows before checking them
  if not found then
    return query select 'empty'::text, v_balance;
    return;
  end if;
  -- An expired chapter-rewrite lock is a rewrite that died: refund it once and free the chapter.
  for c in
    select ch.id, ch.rewrite_op from public.chapters ch
     where ch.book_id = p_book and ch.rewrite_started_at is not null
       and ch.rewrite_started_at <= now() - interval '6 minutes'
  loop
    perform public.fail_chapter_rewrite(p_user, c.id, c.rewrite_op, 'chapter_rewrite_failed');
  end loop;
  if exists (
    select 1 from public.chapters ch
     where ch.book_id = p_book and (ch.status = 'writing' or ch.rewrite_started_at is not null)
  ) then
    select credits_balance into v_balance from public.profiles where id = p_user;
    return query select 'busy'::text, v_balance;
    return;
  end if;
  select * into r from public.spend_credits(p_user, p_amount, p_op, 'book_regenerated', p_meta);
  if not r.ok then
    return query select 'insufficient'::text, r.balance;
    return;
  end if;
  update public.chapters
     set regen_backup = body, body = '', status = 'pending', updated_at = now()
   where book_id = p_book;
  update public.books
     set status = 'draft', regen_op = p_op, regen_started = false, run_id = null, error = null, updated_at = now()
   where id = p_book;
  return query select 'armed'::text, r.balance;
end;
$$;

-- End a whole-book regeneration. new_chapters = chapters that now carry new text; -1 = refused.
--   'done'     (generate run p_run, all chapters ready) -> book ready; previous_body := regen_backup
--   'rollback' (failure) -> every body := regen_backup; previous_body untouched; REFUND (same transaction).
--              p_run must match the live run, or p_run null when the book is already 'failed'.
--   'cancel'   (author) -> refused while a run or a held chapter is live (60 s);
--              rewritten chapters keep the new text (previous_body := regen_backup),
--              the others get regen_backup back; refund only if regen_started = false.
create or replace function public.end_book_regeneration(
  p_book uuid,
  p_user text,
  p_op text,
  p_outcome text,
  p_run text default null
) returns table (new_chapters integer, refunded integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_run text;
  v_updated timestamptz;
  v_started boolean;
  v_new integer := 0;
  v_ref integer := 0;
begin
  perform 1 from public.profiles where id = p_user for update;                 -- profile first
  select b.status, b.run_id, b.updated_at, b.regen_started into v_status, v_run, v_updated, v_started
    from public.books b where b.id = p_book and b.user_id = p_user and b.regen_op = p_op for update;
  if not found then
    return query select -1, 0;
    return;
  end if;
  perform 1 from public.chapters where book_id = p_book for update;

  if p_outcome = 'done' then
    if v_run is distinct from p_run or v_status not in ('outlining', 'writing') then
      return query select -1, 0;
      return;
    end if;
    if exists (select 1 from public.chapters ch where ch.book_id = p_book and ch.status <> 'ready') then
      return query select -1, 0;
      return;
    end if;
    select count(*) into v_new from public.chapters ch where ch.book_id = p_book;
    update public.chapters set previous_body = nullif(regen_backup, ''), regen_backup = null
     where book_id = p_book;
  elsif p_outcome = 'rollback' then
    if p_run is not null and v_run is distinct from p_run then
      return query select -1, 0;
      return;
    end if;
    if p_run is null and v_status <> 'failed' then
      return query select -1, 0;
      return;
    end if;
    update public.chapters
       set body = coalesce(regen_backup, body), regen_backup = null, status = 'ready', updated_at = now()
     where book_id = p_book;
    v_ref := public.refund_credits(p_user, p_op, 'regen_failed');
  elsif p_outcome = 'cancel' then
    if (v_status in ('outlining', 'writing') and v_updated > now() - interval '60 seconds')
       or exists (
         select 1 from public.chapters ch
          where ch.book_id = p_book and ch.status = 'writing'
            and ch.updated_at > now() - interval '60 seconds'
       ) then
      return query select -1, 0;                                                -- a live run: stop it first
      return;
    end if;
    select count(*) into v_new from public.chapters ch where ch.book_id = p_book and ch.status = 'ready';
    update public.chapters set previous_body = nullif(regen_backup, ''), regen_backup = null
     where book_id = p_book and status = 'ready';
    update public.chapters
       set body = coalesce(regen_backup, ''), regen_backup = null, status = 'ready', updated_at = now()
     where book_id = p_book and status <> 'ready';
    if not v_started then
      v_ref := public.refund_credits(p_user, p_op, 'regen_cancelled');
    end if;
  else
    raise exception 'end_book_regeneration: unknown outcome %', p_outcome;
  end if;

  update public.books
     set status = 'ready', regen_op = null, regen_started = false, run_id = null, error = null, updated_at = now()
   where id = p_book;
  return query select v_new, v_ref;
end;
$$;

-- Start a chapter regeneration: checks, spend, claim, in one transaction.
-- outcome: 'claimed' | 'in_progress' | 'done' (this op already finished) | 'spent'
--        | 'busy' | 'conflict' | 'insufficient' | 'not_found'
create or replace function public.start_chapter_rewrite(
  p_book uuid,
  p_chapter uuid,
  p_user text,
  p_op text,
  p_amount integer,
  p_base timestamptz,
  p_meta jsonb
) returns table (outcome text, balance integer, body text, updated_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_balance integer;
  ch record;
  r record;
begin
  select p.credits_balance into v_balance from public.profiles p where p.id = p_user for update;
  if not found then
    return query select 'not_found'::text, 0, null::text, null::timestamptz;
    return;
  end if;
  perform 1 from public.books b where b.id = p_book and b.user_id = p_user for update;
  if not found then
    return query select 'not_found'::text, v_balance, null::text, null::timestamptz;
    return;
  end if;
  select * into ch from public.chapters c where c.id = p_chapter and c.book_id = p_book for update;
  if not found then
    return query select 'not_found'::text, v_balance, null::text, null::timestamptz;
    return;
  end if;
  if ch.rewrite_op = p_op then
    if ch.rewrite_started_at is not null and ch.rewrite_started_at > now() - interval '6 minutes' then
      return query select 'in_progress'::text, v_balance, null::text, null::timestamptz;
      return;
    end if;
    if ch.rewrite_started_at is not null then
      -- this op's lock expired unsettled: refund it once, the request is spent
      perform public.fail_chapter_rewrite(p_user, ch.id, p_op, 'chapter_rewrite_failed');
      select p.credits_balance into v_balance from public.profiles p where p.id = p_user;
      return query select 'spent'::text, v_balance, null::text, null::timestamptz;
      return;
    end if;
    if exists (select 1 from public.credit_ledger l where l.op_key = 'refund:' || p_op) then
      -- this op failed and was refunded: nothing new to replay
      return query select 'spent'::text, v_balance, null::text, null::timestamptz;
      return;
    end if;
    return query select 'done'::text, v_balance, ch.body, ch.updated_at;
    return;
  end if;
  if exists (select 1 from public.credit_ledger l where l.op_key in (p_op, 'refund:' || p_op)) then
    return query select 'spent'::text, v_balance, null::text, null::timestamptz;
    return;
  end if;
  if exists (select 1 from public.books b where b.id = p_book and (b.status <> 'ready' or b.regen_op is not null)) then
    return query select 'busy'::text, v_balance, null::text, null::timestamptz;
    return;
  end if;
  if ch.rewrite_started_at is not null then
    if ch.rewrite_started_at > now() - interval '6 minutes' then
      return query select 'busy'::text, v_balance, null::text, null::timestamptz;
      return;
    end if;
    perform public.fail_chapter_rewrite(p_user, ch.id, ch.rewrite_op, 'chapter_rewrite_failed');  -- died: refund once
    select p.credits_balance into v_balance from public.profiles p where p.id = p_user;
  end if;
  if ch.status <> 'ready' then
    return query select 'busy'::text, v_balance, null::text, null::timestamptz;
    return;
  end if;
  if ch.updated_at <> p_base then
    return query select 'conflict'::text, v_balance, null::text, ch.updated_at;
    return;
  end if;
  select * into r from public.spend_credits(p_user, p_amount, p_op, 'chapter_rewrite', p_meta);
  if not r.ok then
    return query select 'insufficient'::text, r.balance, null::text, null::timestamptz;
    return;
  end if;
  update public.chapters c set rewrite_op = p_op, rewrite_started_at = now()   -- updated_at deliberately untouched
   where c.id = p_chapter;
  return query select 'claimed'::text, r.balance, ch.body, ch.updated_at;
end;
$$;

-- Finish a chapter regeneration. 'saved': new text in body, old in previous_body.
-- 'kept_yours': the author saved meanwhile -> their body stays, the new text goes to
-- previous_body ("switch to the new version"), updated_at NOT bumped (no conflict in their editor).
-- 'lost': the lock is gone (expired and settled): the caller refunds through fail_chapter_rewrite (a no-op then).
create or replace function public.finish_chapter_rewrite(p_chapter uuid, p_op text, p_base timestamptz, p_new text)
returns table (outcome text, updated_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  ch record;
  v_at timestamptz;
begin
  select c.*, b.regen_op as book_regen into ch
    from public.chapters c join public.books b on b.id = c.book_id
   where c.id = p_chapter and c.rewrite_op = p_op and c.rewrite_started_at is not null
   for update of c;
  if not found then
    return query select 'lost'::text, null::timestamptz;
    return;
  end if;
  if ch.updated_at = p_base and ch.status = 'ready' and ch.book_regen is null then
    update public.chapters c
       set previous_body = nullif(c.body, ''), body = p_new, rewrite_started_at = null, updated_at = now()
     where c.id = p_chapter
     returning c.updated_at into v_at;
    return query select 'saved'::text, v_at;
  else
    update public.chapters c set previous_body = p_new, rewrite_started_at = null where c.id = p_chapter;
    return query select 'kept_yours'::text, ch.updated_at;
  end if;
end;
$$;

-- Switch back: swap body and previous_body (one chapter, or all that have one).
-- -1 = book not ready or a regeneration in progress.
create or replace function public.swap_previous_bodies(
  p_book uuid,
  p_user text,
  p_chapter uuid default null,
  p_base timestamptz default null
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  perform 1 from public.books
   where id = p_book and user_id = p_user and status = 'ready' and regen_op is null
   for update;
  if not found then
    return -1;
  end if;
  update public.chapters
     set body = previous_body, previous_body = nullif(body, ''), updated_at = now()
   where book_id = p_book and previous_body is not null
     and (p_chapter is null or id = p_chapter)
     and (p_base is null or updated_at = p_base)
     and rewrite_started_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.fail_chapter_rewrite(text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.start_book_regeneration(uuid, text, text, integer, jsonb) from public, anon, authenticated;
revoke all on function public.end_book_regeneration(uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.start_chapter_rewrite(uuid, uuid, text, text, integer, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function public.finish_chapter_rewrite(uuid, text, timestamptz, text) from public, anon, authenticated;
revoke all on function public.swap_previous_bodies(uuid, text, uuid, timestamptz) from public, anon, authenticated;

grant execute on function public.fail_chapter_rewrite(text, uuid, text, text) to service_role;
grant execute on function public.start_book_regeneration(uuid, text, text, integer, jsonb) to service_role;
grant execute on function public.end_book_regeneration(uuid, text, text, text, text) to service_role;
grant execute on function public.start_chapter_rewrite(uuid, uuid, text, text, integer, timestamptz, jsonb) to service_role;
grant execute on function public.finish_chapter_rewrite(uuid, text, timestamptz, text) to service_role;
grant execute on function public.swap_previous_bodies(uuid, text, uuid, timestamptz) to service_role;
