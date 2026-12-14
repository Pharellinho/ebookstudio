import type { PrintCurrency, PrintSpeed } from "@/lib/print/catalog";

/** A shipping address as the printer needs it (phone included: carriers require one). */
export type PrintAddress = {
  name: string;
  street1: string;
  street2: string | null;
  city: string;
  /** ISO 3166-2 subdivision code without the country prefix, e.g. "NY"; null where the country has none. */
  state: string | null;
  postcode: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
  phone: string;
};

export type PrintOrderStatus =
  | "pending_payment"
  | "expired"
  | "paid"
  | "preparing"
  | "submitted"
  | "in_production"
  | "shipped"
  | "delivered"
  | "failed"
  | "refunded"
  | "canceled";

export type PrintTracking = { id: string | null; urls: string[]; carrier: string | null };

/** One row of public.print_orders (migration 0019). */
export type PrintOrderRow = {
  id: string;
  user_id: string;
  book_id: string | null;
  request_id: string;
  status: PrintOrderStatus;
  book_title: string;
  product: string;
  page_count: number;
  quantity: number;
  currency: PrintCurrency;
  book_amount: number;
  shipping_amount: number;
  total_amount: number | null;
  shipping_level: string;
  shipping_country: string;
  quoted_cost: Record<string, unknown> | null;
  printer_cost: Record<string, unknown> | null;
  stripe_checkout_session_id: string | null;
  stripe_payment_intent_id: string | null;
  shipping_address: PrintAddress | null;
  contact_email: string | null;
  printer: string;
  printer_order_id: string | null;
  printer_status: string | null;
  printer_status_message: string | null;
  tracking: PrintTracking | null;
  interior_path: string | null;
  cover_path: string | null;
  attempts: number;
  last_error: string | null;
  claimed_at: string | null;
  checked_at: string | null;
  notified: Record<string, string>;
  paid_at: string | null;
  submitted_at: string | null;
  shipped_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A shipping speed as quoted to the author (our price, not the printer's cost). */
export type PrintShippingQuote = {
  speed: PrintSpeed;
  /** The printer's level behind it, e.g. "MAIL". */
  level: string;
  /** Smallest currency unit. */
  amount: number;
  /** Business days from order to delivery, production included; null when the printer gave none. */
  daysMin: number | null;
  daysMax: number | null;
  traceable: boolean;
};

/** What the order card reads about one past order (never the address, never internal fields). */
export type PrintOrderSummary = {
  id: string;
  status: PrintOrderStatus;
  createdAt: string;
  currency: PrintCurrency;
  total: number;
  speed: string;
  country: string;
  tracking: PrintTracking | null;
  /** The printer reported a problem with the job (Lulu ERROR): a person is following it up. */
  problem: boolean;
};
