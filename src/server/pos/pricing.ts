import Decimal from "decimal.js";
import { roundMoney, roundToStep, toDecimal } from "@/lib/money";

/**
 * Pure POS pricing engine (no DB / Node / Next imports) shared by the client
 * cart preview and the authoritative server order/payment services.
 * All amounts in/out are 2dp strings, rounded half up.
 */

export class PricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PricingError";
  }
}

export type PricingLine = {
  unitPrice: string;
  quantity: number;
  itemDiscount?: string;
  /** Campaign discount per unit (2dp string); undefined = none. */
  campaignUnitDiscount?: string;
};
export type PricingSettings = {
  taxEnabled: boolean;
  taxRate: string;
  taxInclusive: boolean;
  totalRounding: 0 | 1 | 5;
  /** Packaging charge per takeaway or delivery item (2dp string); "0" / undefined = none. */
  takeawayChargePerItem?: string;
  /** Dine-in service charge in percent of the discounted subtotal; "0" / undefined = none. */
  serviceChargeRate?: string;
  /** Delivery fee of this order (2dp string); only applied to delivery orders. */
  deliveryCharge?: string;
};
export type PricingOrderType = "DINE_IN" | "TAKEAWAY" | "DELIVERY";
export type OrderDiscount = { type: "NONE" | "PERCENT" | "FIXED"; value: string };
export type Totals = {
  /** `itemDiscount` is the manual one; the campaign part is separate. */
  lines: { gross: string; itemDiscount: string; campaignDiscount?: string; lineTotal: string }[];
  grossTotal: string;
  /** Manual item discounts plus campaign discounts. */
  itemDiscountTotal: string;
  campaignDiscountTotal: string;
  subtotal: string;
  orderDiscountAmount: string;
  taxAmount: string;
  /** Packaging (per item × items), service charge and delivery fee; not discounted or taxed. */
  packagingCharge: string;
  serviceCharge: string;
  deliveryCharge: string;
  roundingAdjustment: string;
  total: string;
};

const m = (d: Decimal) => roundMoney(d).toFixed(2);

const AMOUNT_RE = /^\d+(\.\d{1,2})?$/;

/** Strict non-negative decimal, at most 2 decimals; surrounding whitespace is trimmed. */
function parse(value: string | undefined, label: string): Decimal {
  const raw = value === undefined || value === "" ? "0" : value;
  if (typeof raw !== "string") throw new PricingError(`${label} is not a valid amount`);
  const v = raw.trim();
  if (!AMOUNT_RE.test(v)) throw new PricingError(`${label} is not a valid amount`);
  return new Decimal(v);
}

export function computeTotals(
  lines: PricingLine[],
  discount: OrderDiscount,
  s: PricingSettings,
  orderType: PricingOrderType = "DINE_IN",
): Totals {
  let grossTotal = new Decimal(0);
  let itemDiscountTotal = new Decimal(0);
  let subtotal = new Decimal(0);
  let campaignTotal = new Decimal(0);
  const out: Totals["lines"] = [];

  for (const l of lines) {
    if (!Number.isInteger(l.quantity) || l.quantity < 1) {
      throw new PricingError("Quantity must be a whole number of at least 1");
    }
    const unit = parse(l.unitPrice, "Unit price");
    const gross = roundMoney(unit.mul(l.quantity));
    const disc = roundMoney(parse(l.itemDiscount, "Item discount"));
    const campaign = roundMoney(parse(l.campaignUnitDiscount, "Campaign discount").mul(l.quantity));
    const off = disc.plus(campaign);
    if (off.gt(gross)) throw new PricingError("Item discount is more than the line amount");
    const lineTotal = gross.minus(off);
    campaignTotal = campaignTotal.plus(campaign);
    grossTotal = grossTotal.plus(gross);
    itemDiscountTotal = itemDiscountTotal.plus(off);
    subtotal = subtotal.plus(lineTotal);
    out.push({ gross: m(gross), itemDiscount: m(disc), lineTotal: m(lineTotal), ...(campaign.isZero() ? {} : { campaignDiscount: m(campaign) }) });
  }

  let orderDiscount = new Decimal(0);
  if (discount.type !== "NONE" && discount.type !== "PERCENT" && discount.type !== "FIXED") {
    throw new PricingError("Unknown discount type");
  }
  if (discount.type === "PERCENT") {
    const pct = parse(discount.value, "Discount");
    if (pct.gt(100)) throw new PricingError("Discount percent cannot be more than 100");
    orderDiscount = roundMoney(subtotal.mul(pct).div(100));
  } else if (discount.type === "FIXED") {
    orderDiscount = roundMoney(parse(discount.value, "Discount"));
    if (orderDiscount.gt(subtotal)) throw new PricingError("Discount is more than the subtotal");
  }
  const base = subtotal.minus(orderDiscount);

  let tax = new Decimal(0);
  let unrounded = base;
  if (s.taxEnabled) {
    const rate = parse(s.taxRate, "Tax rate");
    if (rate.gt(100)) throw new PricingError("Tax rate cannot be more than 100");
    if (s.taxInclusive) {
      tax = roundMoney(base.minus(base.div(rate.div(100).plus(1))));
    } else {
      tax = roundMoney(base.mul(rate).div(100));
      unrounded = base.plus(tax);
    }
  }

  // Charges are added after tax and never discounted or taxed.
  let packaging = new Decimal(0);
  let service = new Decimal(0);
  let delivery = new Decimal(0);
  if (orderType === "DINE_IN") {
    const rate = parse(s.serviceChargeRate, "Service charge");
    if (rate.gt(100)) throw new PricingError("Service charge cannot be more than 100");
    service = roundMoney(base.mul(rate).div(100));
  } else {
    // Packaging: rate per item (quantity) × items, for everything that leaves the shop.
    const items = lines.reduce((n, l) => n + l.quantity, 0);
    packaging = roundMoney(parse(s.takeawayChargePerItem, "Packaging charge").mul(items));
    if (orderType === "DELIVERY") delivery = roundMoney(parse(s.deliveryCharge, "Delivery charge"));
  }
  unrounded = unrounded.plus(packaging).plus(service).plus(delivery);

  const total = roundToStep(unrounded, s.totalRounding);
  return {
    lines: out,
    grossTotal: m(grossTotal),
    itemDiscountTotal: m(itemDiscountTotal),
    campaignDiscountTotal: m(campaignTotal),
    subtotal: m(subtotal),
    orderDiscountAmount: m(orderDiscount),
    taxAmount: m(tax),
    packagingCharge: m(packaging),
    serviceCharge: m(service),
    deliveryCharge: m(delivery),
    roundingAdjustment: m(total.minus(unrounded)),
    total: m(total),
  };
}

export function discountPercent(t: Totals): string {
  // Campaign discounts never count toward a cashier's limit: the
  // cashier's own discount is measured against the price left after the campaign.
  const gross = toDecimal(t.grossTotal).minus(t.campaignDiscountTotal);
  if (gross.isZero()) return "0.00";
  return m(toDecimal(t.itemDiscountTotal).minus(t.campaignDiscountTotal).plus(t.orderDiscountAmount).div(gross).mul(100));
}

export type PaymentMethod = "CASH" | "CARD" | "BKASH" | "NAGAD" | "ROCKET";
export type TenderInput = { method: PaymentMethod; amount: string; reference?: string };
export type AppliedPayment = { method: PaymentMethod; amount: string; reference?: string };

export function settlePayments(
  total: string,
  tenders: TenderInput[],
): { payments: AppliedPayment[]; paidAmount: string; changeAmount: string } {
  const totalD = parse(total, "Total");
  let remaining = totalD;
  let tendered = new Decimal(0);
  let cash = new Decimal(0);
  const payments: AppliedPayment[] = [];

  const parsed = tenders.map((t) => ({ t, amt: roundMoney(parse(t.amount, "Payment amount")) }));

  for (const { t, amt } of parsed) {
    if (amt.isZero()) continue;
    tendered = tendered.plus(amt);
    if (t.method === "CASH") {
      cash = cash.plus(amt);
      continue;
    }
    if (amt.gt(remaining)) {
      throw new PricingError("Card/mobile amount is more than the amount due");
    }
    remaining = remaining.minus(amt);
    const p: AppliedPayment = { method: t.method, amount: m(amt) };
    if (t.reference) p.reference = t.reference;
    payments.push(p);
  }

  if (cash.gt(0) && remaining.isZero()) {
    throw new PricingError("No cash needed, the bill is already covered");
  }
  const cashApplied = Decimal.min(cash, remaining);
  if (cashApplied.gt(0)) {
    const ref = parsed.find((x) => x.t.method === "CASH" && !x.amt.isZero() && x.t.reference)?.t.reference;
    const p: AppliedPayment = { method: "CASH", amount: m(cashApplied) };
    if (ref) p.reference = ref;
    payments.push(p);
  }
  remaining = remaining.minus(cashApplied);

  if (!remaining.isZero()) throw new PricingError("Amount paid is less than the total");

  return {
    payments,
    paidAmount: m(tendered),
    changeAmount: m(cash.minus(cashApplied)),
  };
}
