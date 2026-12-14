import "server-only";
import { createHmac, timingSafeEqual } from "crypto";
import type { PrintAddress, PrintTracking } from "@/lib/print/types";

/**
 * The Lulu Print API, and nothing else: every call we make to the printer
 * goes through this file, so the rest of the print code deals in plain
 * snapshots and never in Lulu's JSON.
 *
 * Authentication is OAuth client credentials (LULU_CLIENT_KEY and
 * LULU_CLIENT_SECRET). The token is kept in module memory until a minute
 * before it expires; a warm serverless instance reuses it, a cold one asks
 * for a new one, which is cheap. LULU_API_BASE picks the environment and
 * defaults to the SANDBOX, so a missing variable can never print and bill a
 * real book: production must set https://api.lulu.com on purpose.
 *
 * Every request has a timeout. A failure throws a LuluError that says
 * whether trying again later could help (rate limit, Lulu down, network)
 * or not (the printer refused what we sent). Nothing here logs the keys,
 * the token or an address.
 */

const SANDBOX_BASE = "https://api.sandbox.lulu.com";
const TOKEN_PATH = "/auth/realms/glasstree/protocol/openid-connect/token";
const TIMEOUT_MS = 20_000;
/* Creating a job makes Lulu fetch nothing yet, but it validates the
   address and the package synchronously: give it a little more room. */
const CREATE_TIMEOUT_MS = 30_000;
/* Lulu holds a new job this long before production, the window in which it
   can still be canceled (minimum 60, maximum 2880 minutes). */
const PRODUCTION_DELAY_MINUTES = 120;
/* Lulu's limits on a few free-text fields. */
const TITLE_MAX = 255;
const PHONE_MAX = 20;
const MESSAGE_MAX = 500;

export class LuluError extends Error {
  /** HTTP status from Lulu, or 0 when the request never got an answer (network, timeout). */
  status: number;
  /** Lulu's answer, parsed as JSON when it was JSON. May mention submitted fields: never log it whole. */
  body: unknown;
  /** True when the same request may succeed later (429, 5xx, network); false when Lulu refused it. */
  retryable: boolean;

  constructor(message: string, status: number, body: unknown, retryable: boolean) {
    super(message);
    this.name = "LuluError";
    this.status = status;
    this.body = body;
    this.retryable = retryable;
  }
}

/* ------------------------------------------------------------------ */
/* Configuration                                                       */
/* ------------------------------------------------------------------ */

function clientKey(): string {
  return process.env.LULU_CLIENT_KEY?.trim() ?? "";
}

function clientSecret(): string {
  return process.env.LULU_CLIENT_SECRET?.trim() ?? "";
}

export function luluConfigured(): boolean {
  return Boolean(clientKey() && clientSecret());
}

/** The API root, without a trailing slash. The sandbox unless LULU_API_BASE says otherwise. */
export function luluApiBase(): string {
  const base = process.env.LULU_API_BASE?.trim();
  return (base || SANDBOX_BASE).replace(/\/+$/, "");
}

/* ------------------------------------------------------------------ */
/* Token                                                               */
/* ------------------------------------------------------------------ */

type CachedToken = { value: string; expiresAt: number; owner: string };

let cachedToken: CachedToken | null = null;
/* Concurrent calls on a cold instance share one token request. */
let pendingToken: Promise<CachedToken> | null = null;

/* The cache belongs to one key on one environment: if either changes
   between calls (tests, a redeploy with new variables), it is not reused. */
function tokenOwner(): string {
  return `${luluApiBase()}|${clientKey()}`;
}

async function fetchToken(): Promise<CachedToken> {
  const key = clientKey();
  const secret = clientSecret();
  if (!key || !secret) throw new LuluError("lulu_not_configured", 0, null, false);
  const owner = tokenOwner();

  let response: Response;
  try {
    response = await fetch(`${luluApiBase()}${TOKEN_PATH}`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${key}:${secret}`, "utf8").toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    throw networkError("token", error);
  }

  const body = await readBody(response);
  if (!response.ok) {
    /* The token endpoint's body can echo the client id; keep it out of the error. */
    throw new LuluError(`lulu_auth_${response.status}`, response.status, null, isRetryableStatus(response.status));
  }
  const record = asRecord(body);
  const value = typeof record?.access_token === "string" ? record.access_token : "";
  if (!value) throw new LuluError("lulu_auth_no_token", response.status, null, true);
  const lifetimeSeconds = toNumber(record?.expires_in) ?? 300;
  return { value, owner, expiresAt: Date.now() + Math.max(0, lifetimeSeconds - 60) * 1000 };
}

async function accessToken(): Promise<string> {
  const owner = tokenOwner();
  if (cachedToken && cachedToken.owner === owner && cachedToken.expiresAt > Date.now()) return cachedToken.value;
  pendingToken ??= fetchToken().finally(() => {
    pendingToken = null;
  });
  cachedToken = await pendingToken;
  return cachedToken.value;
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function networkError(what: string, error: unknown): LuluError {
  const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
  return new LuluError(timedOut ? `lulu_timeout_${what}` : `lulu_network_${what}`, 0, null, true);
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => "");
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 2000);
  }
}

/**
 * A short, readable reason from a Lulu error body: Django-style
 * `{ field: ["message"] }`, `{ detail: "..." }`, or plain text. Field
 * names and Lulu's own wording only, cut short, so it can be stored as the
 * order's last error.
 */
function describeErrorBody(body: unknown): string {
  if (typeof body === "string") return body.replace(/\s+/g, " ").trim().slice(0, 200);
  const parts: string[] = [];
  const walk = (value: unknown, path: string) => {
    if (parts.length >= 4) return;
    if (typeof value === "string") {
      parts.push(path ? `${path}: ${value}` : value);
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, typeof item === "object" && item !== null ? `${path}[${index}]` : path));
    } else if (value && typeof value === "object") {
      for (const [key, inner] of Object.entries(value)) walk(inner, path ? `${path}.${key}` : key);
    }
  };
  walk(body, "");
  return parts.join("; ").replace(/\s+/g, " ").slice(0, 300);
}

type RequestOptions = {
  method: "GET" | "POST" | "PUT";
  path: string;
  body?: unknown;
  /** False for the public endpoints (shipping options). */
  auth?: boolean;
  timeoutMs?: number;
  /** A label for error messages, e.g. "create_job". */
  what: string;
};

async function request(options: RequestOptions, retriedAuth = false): Promise<{ status: number; body: unknown }> {
  const headers: Record<string, string> = { Accept: "application/json", "Cache-Control": "no-cache" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.auth !== false) headers.Authorization = `Bearer ${await accessToken()}`;

  let response: Response;
  try {
    response = await fetch(`${luluApiBase()}${options.path}`, {
      method: options.method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    throw networkError(options.what, error);
  }

  const body = await readBody(response);

  /* A token can be revoked or expire early: drop it and try once more. */
  if (response.status === 401 && options.auth !== false && !retriedAuth) {
    cachedToken = null;
    return request(options, true);
  }

  if (!response.ok) {
    const reason = describeErrorBody(body);
    const message = `lulu_${options.what}_${response.status}${reason ? `: ${reason}` : ""}`;
    throw new LuluError(message, response.status, body, isRetryableStatus(response.status));
  }
  return { status: response.status, body };
}

/* ------------------------------------------------------------------ */
/* Small parsing helpers (Lulu sends decimals as strings)              */
/* ------------------------------------------------------------------ */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toText(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

/* ------------------------------------------------------------------ */
/* Shipping options                                                    */
/* ------------------------------------------------------------------ */

export type LuluShippingOption = {
  level: string;
  /** Lulu's shipping cost excluding tax, major units of `currency`. */
  costExclTax: number;
  currency: string;
  totalDaysMin: number | null;
  totalDaysMax: number | null;
  traceable: boolean;
  carrier: string | null;
  businessOnly: boolean;
  homeOnly: boolean;
  postboxOk: boolean;
  active: boolean;
};

/**
 * What it costs Lulu to ship one book to a country, per shipping level.
 * Public endpoint, no token. `state` matters for the countries Lulu prices
 * by region (US, CA, ES, IT…): without it the quote can be wrong or empty.
 * Options without a usable cost are left out.
 */
export async function luluShippingOptions(input: {
  product: string;
  pageCount: number;
  quantity: number;
  country: string;
  state?: string | null;
  currency: "USD" | "EUR";
}): Promise<LuluShippingOption[]> {
  const shippingAddress: Record<string, string> = { country: input.country.trim().toUpperCase() };
  if (input.state?.trim()) shippingAddress.state = input.state.trim().toUpperCase();

  const { body } = await request({
    method: "POST",
    path: "/shipping-options/",
    auth: false,
    what: "shipping_options",
    body: {
      currency: input.currency,
      line_items: [{ pod_package_id: input.product, page_count: input.pageCount, quantity: input.quantity }],
      shipping_address: shippingAddress,
    },
  });

  const list = Array.isArray(body) ? body : (asRecord(body)?.results as unknown[] | undefined);
  if (!Array.isArray(list)) throw new LuluError("lulu_shipping_options_unexpected", 200, null, true);

  const options: LuluShippingOption[] = [];
  for (const item of list) {
    const record = asRecord(item);
    if (!record) continue;
    const level = toText(record.level);
    const cost = toNumber(record.cost_excl_tax);
    if (!level || cost === null || cost < 0) continue;
    options.push({
      level,
      costExclTax: cost,
      currency: (toText(record.currency) ?? input.currency).toUpperCase(),
      totalDaysMin: toNumber(record.total_days_min),
      totalDaysMax: toNumber(record.total_days_max),
      traceable: record.traceable === true,
      carrier: toText(record.carrier_service_name),
      businessOnly: record.business_only === true,
      homeOnly: record.home_only === true,
      postboxOk: record.postbox_ok === true,
      active: record.is_active !== false,
    });
  }
  return options;
}

/* ------------------------------------------------------------------ */
/* Cover dimensions                                                    */
/* ------------------------------------------------------------------ */

const PER_INCH: Record<string, number> = { inch: 1, in: 1, pt: 72, mm: 25.4 };

/**
 * The full wrap cover size Lulu expects for this product and page count
 * (back + spine + front, bleed included), in inches.
 */
export async function luluCoverDimensions(input: {
  product: string;
  pageCount: number;
}): Promise<{ widthIn: number; heightIn: number }> {
  const { body } = await request({
    method: "POST",
    path: "/cover-dimensions/",
    what: "cover_dimensions",
    body: { pod_package_id: input.product, interior_page_count: input.pageCount, unit: "inch" },
  });
  const record = asRecord(body);
  const width = toNumber(record?.width);
  const height = toNumber(record?.height);
  const perInch = PER_INCH[toText(record?.unit)?.toLowerCase() ?? "inch"];
  if (width === null || height === null || width <= 0 || height <= 0 || !perInch) {
    throw new LuluError("lulu_cover_dimensions_unexpected", 200, body, false);
  }
  return { widthIn: width / perInch, heightIn: height / perInch };
}

/* ------------------------------------------------------------------ */
/* Print jobs                                                          */
/* ------------------------------------------------------------------ */

export type LuluJobSnapshot = {
  id: string;
  externalId: string | null;
  status: string;
  statusMessage: string | null;
  changedAt: string | null;
  tracking: PrintTracking | null;
  totalCostInclTax: number | null;
  totalCostExclTax: number | null;
  currency: string | null;
};

/* Lulu accepts `^\+?[\d\s\-.\/()]{8,20}$`. Stripe hands us E.164
   ("+33612345678"), which already fits; anything else is cleaned to the
   allowed characters rather than refused here. */
function luluPhone(phone: string): string {
  const cleaned = phone.replace(/[^\d\s\-./()+]/g, "").replace(/(?!^)\+/g, "").trim();
  return cleaned.slice(0, PHONE_MAX);
}

function luluShippingAddress(address: PrintAddress, email: string): Record<string, unknown> {
  const shipping: Record<string, unknown> = {
    name: address.name.trim(),
    street1: address.street1.trim(),
    city: address.city.trim(),
    postcode: address.postcode.trim(),
    country_code: address.country.trim().toUpperCase(),
    phone_number: luluPhone(address.phone),
    /* Carriers write here about delivery problems. Our support address,
       like contact_email: the author's email is never shared with Lulu. */
    email,
  };
  if (address.street2?.trim()) shipping.street2 = address.street2.trim();
  if (address.state?.trim()) shipping.state_code = address.state.trim().toUpperCase();
  return shipping;
}

/**
 * Sends one order to Lulu. Not idempotent on Lulu's side: when this throws
 * after a timeout, the job may exist anyway, so a retry must first look it
 * up with luluFindJobByExternalId.
 */
export async function luluCreatePrintJob(input: {
  externalId: string;
  title: string;
  product: string;
  quantity: number;
  interiorUrl: string;
  coverUrl: string;
  shippingLevel: string;
  contactEmail: string;
  address: PrintAddress;
}): Promise<LuluJobSnapshot> {
  const title = input.title.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX) || "Coloring book";
  const { body } = await request({
    method: "POST",
    path: "/print-jobs/",
    what: "create_job",
    timeoutMs: CREATE_TIMEOUT_MS,
    body: {
      contact_email: input.contactEmail,
      external_id: input.externalId,
      production_delay: PRODUCTION_DELAY_MINUTES,
      shipping_level: input.shippingLevel,
      shipping_address: luluShippingAddress(input.address, input.contactEmail),
      line_items: [
        {
          external_id: input.externalId,
          title,
          quantity: input.quantity,
          printable_normalization: {
            pod_package_id: input.product,
            interior: { source_url: input.interiorUrl },
            cover: { source_url: input.coverUrl },
          },
        },
      ],
    },
  });
  const snapshot = parseLuluJob(body);
  /* Lulu answered 201 with something we cannot read: the job probably
     exists. Retryable, so the next attempt finds it by external id. */
  if (!snapshot) throw new LuluError("lulu_create_job_unexpected", 201, null, true);
  return snapshot;
}

export async function luluGetPrintJob(id: string): Promise<LuluJobSnapshot> {
  const { body } = await request({
    method: "GET",
    path: `/print-jobs/${encodeURIComponent(id)}/`,
    what: "get_job",
  });
  const snapshot = parseLuluJob(body);
  if (!snapshot) throw new LuluError("lulu_get_job_unexpected", 200, null, true);
  return snapshot;
}

/* Jobs in these states will never print; a live job is preferred over them. */
const DEAD_STATUSES = new Set(["REJECTED", "CANCELED", "ERROR"]);

/**
 * The job we already created for this order, if any: the safety net for a
 * create call that timed out after Lulu accepted it. Lulu's list has a
 * free-text `search` over several fields (external_id among them), so the
 * results are filtered to an exact external_id match. With several
 * matches, a live job wins over a rejected or canceled one, then the most
 * recent (highest id).
 */
export async function luluFindJobByExternalId(externalId: string): Promise<LuluJobSnapshot | null> {
  if (!externalId.trim()) return null;
  const query = new URLSearchParams({ search: externalId, page_size: "20", ordering: "-id" });
  const { body } = await request({ method: "GET", path: `/print-jobs/?${query.toString()}`, what: "find_job" });

  const results = asRecord(body)?.results;
  if (!Array.isArray(results)) return null;
  const matches = results
    .map((item) => parseLuluJob(item))
    .filter((job): job is LuluJobSnapshot => job !== null && job.externalId === externalId)
    .sort((a, b) => {
      const deadA = DEAD_STATUSES.has(a.status) ? 1 : 0;
      const deadB = DEAD_STATUSES.has(b.status) ? 1 : 0;
      if (deadA !== deadB) return deadA - deadB;
      return (Number(b.id) || 0) - (Number(a.id) || 0);
    });
  return matches[0] ?? null;
}

/**
 * Asks Lulu to cancel a job. Lulu only allows it before production starts
 * (CREATED, UNPAID, PRODUCTION_DELAYED). True when the job is now
 * canceled; false when Lulu refused (too late, unknown job). Throws a
 * LuluError only when Lulu could not be reached or failed (retryable).
 */
export async function luluCancelPrintJob(id: string): Promise<boolean> {
  try {
    const { body } = await request({
      method: "PUT",
      path: `/print-jobs/${encodeURIComponent(id)}/status/`,
      what: "cancel_job",
      body: { name: "CANCELED" },
    });
    const name = toText(asRecord(body)?.name);
    return name === null || name.toUpperCase() === "CANCELED";
  } catch (error) {
    if (error instanceof LuluError && !error.retryable && error.status >= 400 && error.status < 500) return false;
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Reading a print job (GET body or webhook data)                      */
/* ------------------------------------------------------------------ */

function urlList(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : [value];
  return raw.filter((url): url is string => typeof url === "string" && /^https?:\/\//i.test(url.trim())).map((url) => url.trim());
}

/* Tracking appears in three places depending on the endpoint and its
   version: the job status' line_item_statuses, each line item's own status
   messages, and flat fields on the line item. The first that has an id or
   a link wins. */
function trackingFrom(job: Record<string, unknown>, lineItems: Record<string, unknown>[]): PrintTracking | null {
  const candidates: { id: unknown; urls: unknown; carrier: unknown }[] = [];

  const lineStatuses = asRecord(job.status)?.line_item_statuses;
  if (Array.isArray(lineStatuses)) {
    for (const entry of lineStatuses) {
      const messages = asRecord(asRecord(entry)?.messages);
      if (messages) candidates.push({ id: messages.tracking_id, urls: messages.tracking_urls, carrier: messages.carrier_name });
    }
  }
  for (const item of lineItems) {
    const messages = asRecord(asRecord(item.status)?.messages);
    if (messages) candidates.push({ id: messages.tracking_id, urls: messages.tracking_urls, carrier: messages.carrier_name });
    candidates.push({ id: item.tracking_id, urls: item.tracking_urls, carrier: item.carrier_name });
  }

  for (const candidate of candidates) {
    const id = toText(candidate.id);
    const urls = urlList(candidate.urls);
    if (id || urls.length) return { id, urls, carrier: toText(candidate.carrier) };
  }
  return null;
}

/* The job-level message, plus the first line-item error or file-check
   message when there is one: that is where Lulu explains a rejection. */
function statusMessageFrom(job: Record<string, unknown>, lineItems: Record<string, unknown>[]): string | null {
  const parts: string[] = [];
  const main = toText(asRecord(job.status)?.message);
  if (main) parts.push(main);
  for (const item of lineItems) {
    const messages = asRecord(asRecord(item.status)?.messages);
    if (!messages) continue;
    const error = toText(messages.error);
    if (error) parts.push(error);
    const normalization = asRecord(messages.printable_normalization);
    for (const key of ["interior", "cover"] as const) {
      const list = normalization?.[key];
      if (Array.isArray(list)) {
        const first = list.map(toText).find(Boolean);
        if (first) parts.push(`${key}: ${first}`);
      }
    }
    if (parts.length > 1) break;
  }
  const message = [...new Set(parts)].join(" — ");
  return message ? message.slice(0, MESSAGE_MAX) : null;
}

/**
 * A print job as we keep it, from Lulu's JSON (GET /print-jobs/{id}/, the
 * list's results, or a webhook's `data`). Null when it is not a print job
 * (no id or no status name).
 */
export function parseLuluJob(data: unknown): LuluJobSnapshot | null {
  const job = asRecord(data);
  if (!job) return null;
  const id = toText(job.id);
  const statusRecord = asRecord(job.status);
  const status = toText(statusRecord?.name ?? job.status)?.toUpperCase() ?? null;
  if (!id || !status) return null;

  const rawItems = Array.isArray(job.line_items) ? job.line_items : Array.isArray(job.items) ? job.items : [];
  const lineItems = rawItems.map(asRecord).filter((item): item is Record<string, unknown> => item !== null);
  const costs = asRecord(job.costs);

  return {
    id,
    externalId: toText(job.external_id),
    status,
    statusMessage: statusMessageFrom(job, lineItems),
    changedAt: toText(statusRecord?.changed),
    tracking: trackingFrom(job, lineItems),
    totalCostInclTax: toNumber(costs?.total_cost_incl_tax),
    totalCostExclTax: toNumber(costs?.total_cost_excl_tax),
    currency: toText(costs?.currency)?.toUpperCase() ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* Webhook signature                                                   */
/* ------------------------------------------------------------------ */

/**
 * Checks the Lulu-HMAC-SHA256 header: HMAC-SHA256 of the raw body, keyed
 * with our API client secret. Lulu's documentation does not say how the
 * digest is encoded; it is checked as hex first, then as base64, both
 * compared in constant time. False when Lulu is not configured.
 */
export function verifyLuluSignature(rawBody: string, header: string | null): boolean {
  const secret = clientSecret();
  if (!secret || !header) return false;
  const given = header.trim();
  if (!given || given.length > 256) return false;

  const expected = createHmac("sha256", Buffer.from(secret, "utf8")).update(Buffer.from(rawBody, "utf8")).digest();

  const candidates: Buffer[] = [];
  if (/^[0-9a-f]{64}$/i.test(given)) candidates.push(Buffer.from(given, "hex"));
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(given)) {
    candidates.push(Buffer.from(given.replace(/-/g, "+").replace(/_/g, "/"), "base64"));
  }
  return candidates.some((candidate) => candidate.length === expected.length && timingSafeEqual(candidate, expected));
}
