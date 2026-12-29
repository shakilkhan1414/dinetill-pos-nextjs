/** Payment methods in the order they are listed everywhere. */
export const PAYMENT_METHODS = [
  { key: "CASH", label: "Cash" },
  { key: "CARD", label: "Card" },
  { key: "BKASH", label: "bKash" },
  { key: "NAGAD", label: "Nagad" },
  { key: "ROCKET", label: "Rocket" },
] as const;

export function paymentLabel(method: string): string {
  return PAYMENT_METHODS.find((m) => m.key === method)?.label ?? method;
}

/** Axis tick label: ৳0, ৳850, ৳1.2k, ৳12k, ৳1.5M. Display only. */
export function compactBDT(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  const trim = (v: number) => (v >= 10 ? Math.round(v).toString() : (Math.round(v * 10) / 10).toString());
  if (abs >= 1_000_000) return `${sign}৳${trim(abs / 1_000_000)}M`;
  if (abs >= 1_000) return `${sign}৳${trim(abs / 1_000)}k`;
  return `${sign}৳${Math.round(abs)}`;
}

/** Plot value for a 2-dp money string (rendering only; never used for sums). */
export const plot = (money: string): number => Number(money);

/** 0 → "12 AM", 13 → "1 PM". */
export const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;

/** Change against the previous period in whole percent; null when there is nothing to compare with. */
export function changePercent(current: string | number, previous: string | number): number | null {
  const before = Number(previous);
  return before > 0 ? Math.round(((Number(current) - before) / before) * 100) : null;
}
