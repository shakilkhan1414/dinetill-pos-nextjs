import dayjs from "dayjs";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import Decimal from "decimal.js";
import { z } from "zod";
import { DHAKA_TZ } from "@/lib/dates";
import { roundMoney } from "@/lib/money";

dayjs.extend(utc);
dayjs.extend(timezone);

/**
 * Pure discount-campaign rules (no DB / Node / Next imports), shared by the
 * till preview and the authoritative server order/payment services.
 */

export type Campaign = {
  id: number;
  name: string;
  type: "PERCENT" | "FIXED";
  /** Percent, or taka off each unit (2dp string). */
  value: string;
  allProducts: boolean;
  /** The selected items, or with `allProducts` the items left out. */
  productIds: number[];
  /** ISO instants; the campaign runs while startsAt <= now < endsAt. */
  startsAt: string;
  endsAt: string;
  stoppedAt: string | null;
};

export const MANUAL_OFF = "Manual discounts are off while a campaign is running";
export const CAMPAIGN_PRICE_CHANGED = "The campaign price has changed. Add it again as a new item.";

export function liveCampaigns(all: Campaign[], now: Date): Campaign[] {
  const t = now.getTime();
  return all.filter((c) => c.stoppedAt === null && Date.parse(c.startsAt) <= t && t < Date.parse(c.endsAt));
}

/** Taka off one unit of `productId`: the best single running campaign, "0.00" when none. */
export function campaignUnitDiscount(all: Campaign[], productId: number, unitPrice: string, now: Date): string {
  const price = new Decimal(unitPrice);
  let best = new Decimal(0);
  for (const c of liveCampaigns(all, now)) {
    if (c.allProducts === c.productIds.includes(productId)) continue; // left out, or not selected
    const off = c.type === "PERCENT" ? roundMoney(price.mul(c.value).div(100)) : new Decimal(c.value);
    best = Decimal.max(best, Decimal.min(off, price));
  }
  return best.toFixed(2);
}

export const campaignInput = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(100, "Name must be at most 100 characters"),
    type: z.enum(["PERCENT", "FIXED"], { error: "Choose a discount type" }),
    value: z
      .string()
      .trim()
      .regex(/^\d{1,8}(\.\d{1,2})?$/, "Discount is not a valid amount")
      .refine((v) => Number(v) > 0, "Discount must be more than 0"),
    allProducts: z.boolean(),
    productIds: z.array(z.number().int().positive()).max(1000).default([]),
    startsAt: z.iso.datetime({ offset: true, message: "Choose a start date and time" }),
    endsAt: z.iso.datetime({ offset: true, message: "Choose an end date and time" }),
  })
  .superRefine((v, ctx) => {
    if (v.type === "PERCENT" && Number(v.value) > 100) {
      ctx.addIssue({ code: "custom", path: ["value"], message: "Discount percent cannot be more than 100" });
    }
    if (!v.allProducts && v.productIds.length === 0) {
      ctx.addIssue({ code: "custom", path: ["productIds"], message: "Choose at least one item" });
    }
    if (Date.parse(v.endsAt) <= Date.parse(v.startsAt)) {
      ctx.addIssue({ code: "custom", path: ["endsAt"], message: "End must be after the start" });
    }
  });
export type CampaignInput = z.input<typeof campaignInput>;

export type CampaignStatus = "Scheduled" | "Running" | "Ended" | "Stopped";

export function campaignStatus(c: Campaign, now: Date): CampaignStatus {
  if (c.stoppedAt !== null) return "Stopped";
  if (now.getTime() < Date.parse(c.startsAt)) return "Scheduled";
  return liveCampaigns([c], now).length ? "Running" : "Ended";
}

/** A shop-time date ("YYYY-MM-DD") and time ("HH:mm") as an ISO instant; "" while either is missing. */
export function dhakaInstant(ymd: string, hm: string): string {
  if (!ymd || !hm) return "";
  const d = dayjs.tz(`${ymd} ${hm}`, DHAKA_TZ);
  return d.isValid() ? d.toISOString() : "";
}

/** Play runs a campaign now: a stopped one again, or a scheduled one early. */
export function canPlay(c: Campaign, now: Date): boolean {
  if (now.getTime() >= Date.parse(c.endsAt)) return false;
  const status = campaignStatus(c, now);
  return status === "Stopped" || status === "Scheduled";
}

export function canStop(c: Campaign, now: Date): boolean {
  const status = campaignStatus(c, now);
  return status === "Running" || status === "Scheduled";
}

/** A running campaign must be stopped first. */
export function canDelete(c: Campaign, now: Date): boolean {
  return campaignStatus(c, now) !== "Running";
}

/** Same rule as deleting: a running campaign can only be stopped. */
export const canEdit = canDelete;
