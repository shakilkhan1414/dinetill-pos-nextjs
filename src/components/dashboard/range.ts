import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { DHAKA_TZ, type DateRange, type RangePreset } from "@/lib/dates";

dayjs.extend(utc);
dayjs.extend(timezone);

/**
 * Pure, client-safe helpers for the dashboard date filter. They mirror
 * `parseRangeParams` (server) so a preset/range survives a URL round-trip.
 */

export type DashboardPreset = RangePreset | "custom";

export const PRESET_LABELS: Record<DashboardPreset, string> = {
  today: "Today",
  yesterday: "Yesterday",
  this_week: "This week",
  this_month: "This month",
  last_month: "Last month",
  custom: "Custom",
};

export const PRESET_ORDER: DashboardPreset[] = ["today", "yesterday", "this_week", "this_month", "last_month", "custom"];

export type RangeSearchParams = { preset: DashboardPreset; from?: string; to?: string };

/** Inclusive Dhaka calendar dates (YYYY-MM-DD) covered by an end-exclusive range. */
export function inclusiveDhakaDates(range: DateRange): { from: string; to: string } {
  const from = dayjs(range.start).tz(DHAKA_TZ).format("YYYY-MM-DD");
  const to = dayjs(range.end).tz(DHAKA_TZ).subtract(1, "day").format("YYYY-MM-DD");
  return { from, to };
}

/** "Today · 10 Dec 2026", "1 Dec – 10 Dec 2026", "This month · 1 Dec – 31 Dec 2026". */
export function rangeLabel(preset: DashboardPreset, range: DateRange): string {
  const s = dayjs(range.start).tz(DHAKA_TZ);
  const e = dayjs(range.end).tz(DHAKA_TZ).subtract(1, "day");
  let dates: string;
  if (s.format("YYYY-MM-DD") === e.format("YYYY-MM-DD")) dates = s.format("D MMM YYYY");
  else if (s.year() === e.year()) dates = `${s.format("D MMM")} – ${e.format("D MMM YYYY")}`;
  else dates = `${s.format("D MMM YYYY")} – ${e.format("D MMM YYYY")}`;
  return preset === "custom" ? dates : `${PRESET_LABELS[preset]} · ${dates}`;
}

/** URL search params for a filter state (inverse of `parseRangeParams`). */
export function toSearchParams(preset: DashboardPreset, range: DateRange): RangeSearchParams {
  if (preset !== "custom") return { preset };
  return { preset, ...inclusiveDhakaDates(range) };
}

export function toQueryString(preset: DashboardPreset, range: DateRange): string {
  const p = toSearchParams(preset, range);
  const qs = new URLSearchParams();
  qs.set("preset", p.preset);
  if (p.from) qs.set("from", p.from);
  if (p.to) qs.set("to", p.to);
  return `?${qs.toString()}`;
}
