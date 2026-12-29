/** String helpers: money formatting, Dhaka date/time. */

/** Visible width in columns (code points). */
export const width = (s: string) => [...s].length;

/** "12345.5" → "৳12,345.50"; "-0.25" → "-৳0.25". String-based: no float maths. */
export function money(amount: string, symbol: string): string {
  const v = amount.trim();
  const neg = v.startsWith("-");
  const [intRaw, frac = ""] = v.replace(/^[-+]/, "").split(".");
  const int = intRaw.replace(/^0+(?=\d)/, "") || "0";
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const body = `${grouped}.${frac.padEnd(2, "0").slice(0, 2)}`;
  return `${neg && !isZero(v) ? "-" : ""}${symbol}${body}`;
}

/** "0", "0.00", "-0.00" → true. */
export const isZero = (amount: string) => /^[-+]?0*(\.0*)?$/.test(amount.trim());

/** Bangladesh is UTC+6 all year (no DST). */
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
/** Fixed English abbreviations (locale data can give "Sept"). */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");
const dhaka = (iso: string | Date) => new Date(new Date(iso).getTime() + DHAKA_OFFSET_MS);

/** "10-Dec-2026" in Dhaka. */
export function formatDhakaDate(iso: string | Date): string {
  const d = dhaka(iso);
  return `${two(d.getUTCDate())}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

/** "02:05 PM" in Dhaka. */
export function formatDhakaTime(iso: string | Date): string {
  const d = dhaka(iso);
  const h = d.getUTCHours();
  return `${two(h % 12 === 0 ? 12 : h % 12)}:${two(d.getUTCMinutes())} ${h < 12 ? "AM" : "PM"}`;
}
