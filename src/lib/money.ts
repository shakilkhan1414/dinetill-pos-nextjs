import Decimal from "decimal.js";

export function toDecimal(v: Decimal.Value): Decimal {
  return new Decimal(v);
}

/** Round to 2 decimal places, half up. */
export function roundMoney(v: Decimal.Value): Decimal {
  return toDecimal(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Round to nearest multiple of step (half up). step 0 = no rounding. */
export function roundToStep(v: Decimal.Value, step: 0 | 1 | 5): Decimal {
  const d = toDecimal(v);
  if (step === 0) return d;
  return d.div(step).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).mul(step);
}

export function formatBDT(v: Decimal.Value, opts?: { symbol?: string }): string {
  const d = roundMoney(v);
  const neg = d.isNegative() && !d.isZero();
  const [int, frac] = d.abs().toFixed(2).split(".");
  const num = `${int.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${frac}`;
  const symbol = opts?.symbol;
  const body = symbol && symbol !== "৳" ? `${symbol} ${num}` : `৳${num}`;
  return neg ? `-${body}` : body;
}
