import type { RangePreset } from "@/lib/dates";
import { parseRangeParams } from "@/server/analytics/dashboard";
import { DEFAULT_PAGE_SIZE } from "@/components/reports/report-query";
import { PAGE_SIZES, type ReportDefinition, type ReportParams } from "./framework";

/*
 * URL search params ⇄ ReportParams, shared by the report page (lenient: bad
 * values fall back to defaults) and the export route (strict: 400).
 *
 *   preset=today|yesterday|this_week|this_month|last_month | preset=custom&from&to (≤ 366 days)
 *   q=<search>  sort=<column key>&dir=asc|desc  page=<n ≥ 1>  pageSize=25|50|100 (|all: export route only)
 *   <filter key>=<value> for each of the definition's filters
 */

export const INVALID_RANGE_WARNING = "That custom date range is not valid (use dates in YYYY-MM-DD, from on or before to, at most 366 days), so today is shown instead.";
export const UNKNOWN_PRESET_WARNING = "That date range is not recognised, so today is shown instead.";
const MAX_SEARCH = 100;
/** Largest page the report page renders (a page URL with pageSize=all gets this). */
export const MAX_PAGE_SIZE = 5000;

export type ParsedReportParams = {
  params: ReportParams;
  preset: RangePreset | "custom";
  /** Lenient mode only: the requested range was unusable and the default (today) applies instead. */
  warning?: string;
};

type Get = (k: string) => string | undefined;

export function parseReportParams(
  get: Get,
  def: ReportDefinition,
  weekStartDay: number,
  now: Date = new Date(),
  strict = false,
): { ok: true; value: ParsedReportParams } | { ok: false; error: string } {
  const range = { preset: get("preset"), from: get("from"), to: get("to") };
  const parsed = parseRangeParams(range, now, weekStartDay);
  if (strict) {
    // parseRangeParams falls back to "today"; an export must not silently do that.
    if (range.preset === "custom" && parsed.preset !== "custom")
      return { ok: false, error: "Invalid date range (YYYY-MM-DD, from ≤ to, at most 366 days)." };
    if (range.preset !== undefined && parsed.preset !== range.preset) return { ok: false, error: "Unknown date preset." };
    if (range.preset !== "custom" && (range.from !== undefined || range.to !== undefined))
      return { ok: false, error: "Use preset=custom with from/to." };
  }

  let warning: string | undefined;
  if (!strict) {
    if (range.preset === "custom" && parsed.preset !== "custom") warning = INVALID_RANGE_WARNING;
    else if (range.preset !== undefined && range.preset !== "custom" && parsed.preset !== range.preset) warning = UNKNOWN_PRESET_WARNING;
  }

  const rawSize = get("pageSize");
  let pageSize = PAGE_SIZES.find((s) => String(s) === rawSize);
  if (rawSize !== undefined && !pageSize && strict) return { ok: false, error: "pageSize must be 25, 50, 100 or all." };
  pageSize ??= DEFAULT_PAGE_SIZE;
  // "all" is for the export route only; the page clamps it to the largest page.
  if (pageSize === "all" && !strict) pageSize = MAX_PAGE_SIZE;

  const rawPage = get("page");
  let page = rawPage === undefined ? 1 : Number(rawPage);
  if (!Number.isInteger(page) || page < 1) {
    if (strict) return { ok: false, error: "page must be a positive whole number." };
    page = 1;
  }

  const search = get("q")?.trim().slice(0, MAX_SEARCH) || undefined;

  const sortKey = get("sort");
  const dir = get("dir");
  if (strict && dir !== undefined && dir !== "asc" && dir !== "desc") return { ok: false, error: "dir must be asc or desc." };
  const sort = sortKey ? { key: sortKey, dir: dir === "desc" ? ("desc" as const) : ("asc" as const) } : undefined;

  const extra: Record<string, string> = {};
  for (const f of def.filters ?? []) {
    const v = get(f.key);
    if (v === undefined || v === "") continue;
    if (f.options && !f.options.some((o) => o.value === v)) {
      if (strict) return { ok: false, error: `Unknown value for ${f.label}.` };
      continue;
    }
    extra[f.key] = v.slice(0, MAX_SEARCH);
  }

  return {
    ok: true,
    value: {
      preset: parsed.preset,
      ...(warning ? { warning } : {}),
      params: {
        range: parsed.range,
        search,
        sort,
        page,
        pageSize,
        ...(Object.keys(extra).length ? { extra } : {}),
      },
    },
  };
}
