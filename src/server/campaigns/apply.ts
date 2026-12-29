import type Decimal from "decimal.js";
import { DomainError } from "@/server/errors";
import { CAMPAIGN_PRICE_CHANGED, campaignUnitDiscount, liveCampaigns, MANUAL_OFF, type Campaign } from "./rules";

/** While a campaign runs, a manual discount may be kept or lowered, never added or raised. */
export function assertManualAllowed(campaigns: Campaign[], now: Date, previousPercent: Decimal, nextPercent: Decimal): void {
  // 0.01pp: both percents are rounded to 2dp (PERCENT_TOLERANCE in orders.ts).
  if (nextPercent.gt(previousPercent.plus("0.01")) && liveCampaigns(campaigns, now).length > 0) {
    throw new DomainError(MANUAL_OFF, "discount");
  }
}

/** More of a placed line is only allowed while its campaign discount is still what a new item would get. */
export function assertSameCampaignPrice(
  line: { productId: number | null; unitPrice: string; campaignUnitDiscount: string },
  campaigns: Campaign[],
  now: Date,
): void {
  const current = line.productId === null ? "0.00" : campaignUnitDiscount(campaigns, line.productId, line.unitPrice, now);
  if (current !== line.campaignUnitDiscount) throw new DomainError(CAMPAIGN_PRICE_CHANGED, "items");
}
