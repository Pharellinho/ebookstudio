/**
 * Printed copies: what we sell, where we ship, and at what price.
 *
 * The printer is Lulu (Print API). A coloring book is printed as an 8.5 × 11
 * in black-and-white paperback, perfect bound, on 60# uncoated white paper
 * with a matte cover, one picture per sheet (a blank page behind each, so
 * markers never show through).
 *
 * Plain data and arithmetic only: no server code, so the order card in the
 * browser shows the same prices and page counts the server charges.
 */

/** Lulu pod_package_id, in the "dotted" format (the old one ends 1 Feb 2027). */
export const COLORING_PRODUCT = "0850X1100.BW.STD.PB.060UW444.MXX";

/** Lulu prints perfect-bound books from this many interior pages. */
export const PRINT_MIN_PAGES = 32;
/** Front matter of a coloring interior: the title page and "This book belongs to". */
export const COLORING_FRONT_PAGES = 2;

export type PrintCurrency = "usd" | "eur";

/** The book itself, in the smallest currency unit. Shipping is a separate line. */
export const BOOK_PRICE: Record<PrintCurrency, number> = { usd: 1799, eur: 1799 };

/** Added to the printer's shipping cost, in major units (the rest rounds up to .99). */
const SHIPPING_MARKUP = 1;

export type PrintCountry = {
  code: string;
  name: string;
  currency: PrintCurrency;
  /**
   * Lulu needs a state to quote these countries. The quote uses a
   * representative one; the real address, state included, comes from
   * Checkout and is what the printer ships to.
   */
  quoteState?: string;
};

const EU: [string, string][] = [
  ["AT", "Austria"],
  ["BE", "Belgium"],
  ["BG", "Bulgaria"],
  ["HR", "Croatia"],
  ["CY", "Cyprus"],
  ["CZ", "Czechia"],
  ["DK", "Denmark"],
  ["EE", "Estonia"],
  ["FI", "Finland"],
  ["FR", "France"],
  ["DE", "Germany"],
  ["GR", "Greece"],
  ["HU", "Hungary"],
  ["IE", "Ireland"],
  ["IT", "Italy"],
  ["LV", "Latvia"],
  ["LT", "Lithuania"],
  ["LU", "Luxembourg"],
  ["MT", "Malta"],
  ["NL", "Netherlands"],
  ["PL", "Poland"],
  ["PT", "Portugal"],
  ["RO", "Romania"],
  ["SK", "Slovakia"],
  ["SI", "Slovenia"],
  ["ES", "Spain"],
  ["SE", "Sweden"],
];

const QUOTE_STATES: Record<string, string> = { US: "NY", CA: "ON", ES: "M", IT: "RM" };

/**
 * Where a printed copy can go at launch: the countries where Lulu prints
 * locally (no import duties for the buyer). US dollars outside the euro
 * list, euros inside it.
 */
const LISTED: PrintCountry[] = [
  { code: "US", name: "United States", currency: "usd" },
  { code: "CA", name: "Canada", currency: "usd" },
  { code: "GB", name: "United Kingdom", currency: "usd" },
  ...EU.map(([code, name]): PrintCountry => ({ code, name, currency: "eur" })),
];

export const PRINT_COUNTRIES: PrintCountry[] = LISTED
  .map((country) => (QUOTE_STATES[country.code] ? { ...country, quoteState: QUOTE_STATES[country.code] } : country))
  .sort((a, b) => a.name.localeCompare(b.name));

export function printCountry(code: unknown): PrintCountry | null {
  if (typeof code !== "string") return null;
  const upper = code.trim().toUpperCase();
  return PRINT_COUNTRIES.find((country) => country.code === upper) ?? null;
}

/**
 * Interior pages sent to the printer for a coloring book of `pictures`
 * pictures: the two front pages, each picture followed by a blank page, then
 * blank pages up to Lulu's minimum, and always an even count.
 */
export function coloringPrintPageCount(pictures: number): number {
  const pages = COLORING_FRONT_PAGES + Math.max(0, Math.floor(pictures)) * 2;
  const atLeast = Math.max(pages, PRINT_MIN_PAGES);
  return atLeast % 2 === 0 ? atLeast : atLeast + 1;
}

/** What we charge for shipping, smallest unit, from the printer's cost excluding tax (major units). */
export function shippingPrice(printerCost: number): number {
  return Math.ceil(printerCost + SHIPPING_MARKUP) * 100 - 1;
}

/**
 * The shipping speeds offered, at most two: "Standard", the cheapest, and
 * "Faster", the cheapest of the tracked courier levels. Overnight is never
 * offered: the book takes days to print anyway.
 */
export const SPEED_LEVELS = {
  standard: ["MAIL", "PRIORITY_MAIL"],
  faster: ["GROUND", "GROUND_HD", "EXPEDITED"],
} as const;

export type PrintSpeed = keyof typeof SPEED_LEVELS;

export function formatMoney(amount: number, currency: PrintCurrency): string {
  return new Intl.NumberFormat(currency === "eur" ? "en-IE" : "en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(amount / 100);
}
