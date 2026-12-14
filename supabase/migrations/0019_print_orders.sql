-- Printed copies: an author pays (Stripe Checkout, one-time payment) for a
-- paperback of a finished book, which a print-on-demand partner (Lulu) prints
-- and ships to the address given at checkout.
--
-- An order is a financial and legal record: it outlives the book and the
-- account. Hence no cascade: user_id and book_id are plain columns without
-- foreign keys, and what was ordered (title, page count, product) is kept as
-- a snapshot on the row.
--
-- Status, in order (src/lib/print/orders.ts is the only writer):
--   pending_payment  the Checkout is open
--   expired          the Checkout closed unpaid
--   paid             Stripe confirmed the payment; nothing sent to the printer yet
--   preparing        a request holds the order and is building / sending the files
--   submitted        the printer accepted the job (printer_order_id set)
--   in_production    the printer is printing it
--   shipped          on its way (tracking set)
--   delivered        the carrier says delivered (not every carrier reports it)
--   failed           files or printer refused, will be retried (attempts < max)
--   refunded         the payment was refunded in full; nothing will ship
--   canceled         the printer canceled the job
--
-- Same posture as the other tables: the app talks to the database with the
-- service role; anon and authenticated get nothing.

create table if not exists public.print_orders (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  book_id uuid,
  request_id text not null,                      -- the browser's id for this click: a double click opens one order
  status text not null default 'pending_payment',

  -- what was ordered (snapshot)
  book_title text not null,
  product text not null,                         -- printer product code, e.g. Lulu pod_package_id
  page_count integer not null,                   -- interior pages as sent to the printer (after padding)
  quantity integer not null default 1,

  -- money (smallest currency unit)
  currency text not null,                        -- 'usd' | 'eur'
  book_amount integer not null,
  shipping_amount integer not null,
  total_amount integer,                          -- what Stripe actually charged, tax included, once paid
  shipping_level text not null,                  -- printer shipping level, e.g. MAIL
  shipping_country text not null,                -- ISO 3166-1 alpha-2
  quoted_cost jsonb,                             -- the printer's shipping quote used for the price
  printer_cost jsonb,                            -- the printer's own total for the job, once known

  -- Stripe
  stripe_checkout_session_id text unique,
  stripe_payment_intent_id text unique,

  -- shipping address from Checkout (name, street1, street2, city, state, postcode, country, phone)
  shipping_address jsonb,
  contact_email text,                            -- where order emails go

  -- printer
  printer text not null default 'lulu',
  printer_order_id text unique,
  printer_status text,
  printer_status_message text,
  tracking jsonb,                                -- { id, urls[], carrier }
  interior_path text,                            -- files in the covers bucket, under print/<order id>/
  cover_path text,

  -- processing
  attempts integer not null default 0,
  last_error text,
  claimed_at timestamptz,                        -- when the current 'preparing' run started (stale after 10 min)
  checked_at timestamptz,                        -- last time the printer was asked for the status
  notified jsonb not null default '{}'::jsonb,   -- emails already sent: { confirmed: ts, shipped: ts, refunded: ts }

  paid_at timestamptz,
  submitted_at timestamptz,
  shipped_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists print_orders_user_request_idx
  on public.print_orders (user_id, request_id);

create index if not exists print_orders_book_idx
  on public.print_orders (book_id, created_at desc);

create index if not exists print_orders_user_idx
  on public.print_orders (user_id, created_at desc);

alter table public.print_orders enable row level security;
revoke all on public.print_orders from anon, authenticated;

-- Printer webhook deliveries already handled, so a redelivery is a no-op.
create table if not exists public.printer_events (
  id text primary key,                           -- e.g. lulu:<job id>:<status>:<changed>
  printer text not null,
  processed_at timestamptz not null default now()
);

alter table public.printer_events enable row level security;
revoke all on public.printer_events from anon, authenticated;
