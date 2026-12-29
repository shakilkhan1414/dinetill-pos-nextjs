import { brand } from "@/theme/theme";

/**
 * Chart tokens. Brand red leads, saffron follows, then muted earthy/cool
 * complements (validated for adjacent-pair separation on white; series are
 * always also named in a legend or table, so identity is never colour-alone).
 */
export const CHART = {
  primary: brand.red,
  secondary: brand.saffron,
  text: brand.charcoal,
  muted: brand.muted,
  grid: "#EFE6D8",
  surface: "#FFFFFF",
} as const;

export const CATEGORICAL = [brand.red, brand.saffron, "#3F6DB5", "#4E8F5C", "#9A5B2E"] as const;

/** Colour follows the method, never its rank. */
export const PAYMENT_METHODS = [
  { key: "CASH", label: "Cash", color: CATEGORICAL[0] },
  { key: "CARD", label: "Card", color: CATEGORICAL[1] },
  { key: "BKASH", label: "bKash", color: CATEGORICAL[2] },
  { key: "NAGAD", label: "Nagad", color: CATEGORICAL[3] },
  { key: "ROCKET", label: "Rocket", color: CATEGORICAL[4] },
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

export const allZero = (values: string[] | number[]): boolean => values.every((v) => Number(v) === 0);
