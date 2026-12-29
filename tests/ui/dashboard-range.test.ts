import { describe, expect, it } from "vitest";
import { customRange, presetRange, type RangePreset } from "@/lib/dates";
import { parseRangeParams } from "@/server/analytics/dashboard";
import { previousRange } from "@/server/analytics/breakdowns";
import { rangeLabel, toSearchParams, toQueryString } from "@/components/dashboard/range";
import { changePercent, compactBDT, hourLabel } from "@/components/dashboard/chart-utils";

// 10 Dec 2026, 15:00 Dhaka (a Thursday).
const NOW = new Date("2026-12-10T09:00:00Z");
const WSD = 6;

describe("rangeLabel", () => {
  it("labels a single-day preset with its name and date", () => {
    expect(rangeLabel("today", presetRange("today", NOW, WSD))).toBe("Today · 10 Dec 2026");
    expect(rangeLabel("yesterday", presetRange("yesterday", NOW, WSD))).toBe("Yesterday · 9 Dec 2026");
  });

  it("labels a custom multi-day range inclusively", () => {
    expect(rangeLabel("custom", customRange("2026-12-01", "2026-12-10"))).toBe("1 Dec – 10 Dec 2026");
  });

  it("labels a custom single day with just the date", () => {
    expect(rangeLabel("custom", customRange("2026-12-10", "2026-12-10"))).toBe("10 Dec 2026");
  });

  it("shows both years when a custom range spans a new year", () => {
    expect(rangeLabel("custom", customRange("2025-12-28", "2026-01-03"))).toBe("28 Dec 2025 – 3 Jan 2026");
  });

  it("prefixes multi-day presets with their name", () => {
    expect(rangeLabel("this_month", presetRange("this_month", NOW, WSD))).toBe("This month · 1 Dec – 31 Dec 2026");
    expect(rangeLabel("last_month", presetRange("last_month", NOW, WSD))).toBe("Last month · 1 Nov – 30 Nov 2026");
    // Week starts Saturday: Sat 5 Dec – Fri 11 Dec.
    expect(rangeLabel("this_week", presetRange("this_week", NOW, WSD))).toBe("This week · 5 Dec – 11 Dec 2026");
  });
});

describe("toSearchParams", () => {
  const presets: RangePreset[] = ["today", "yesterday", "this_week", "this_month", "last_month"];

  it.each(presets)("round-trips preset %s through parseRangeParams", (preset) => {
    const range = presetRange(preset, NOW, WSD);
    const params = toSearchParams(preset, range);
    expect(params).toEqual({ preset });
    expect(parseRangeParams(params, NOW, WSD)).toEqual({ preset, range });
  });

  it("round-trips a custom range with inclusive Dhaka dates", () => {
    const range = customRange("2026-11-15", "2026-12-02");
    const params = toSearchParams("custom", range);
    expect(params).toEqual({ preset: "custom", from: "2026-11-15", to: "2026-12-02" });
    expect(parseRangeParams(params, NOW, WSD)).toEqual({ preset: "custom", range });
  });

  it("round-trips a single-day custom range", () => {
    const range = customRange("2026-12-10", "2026-12-10");
    expect(parseRangeParams(toSearchParams("custom", range), NOW, WSD)).toEqual({ preset: "custom", range });
  });

  it("builds a query string", () => {
    expect(toQueryString("today", presetRange("today", NOW, WSD))).toBe("?preset=today");
    expect(toQueryString("custom", customRange("2026-12-01", "2026-12-10"))).toBe(
      "?preset=custom&from=2026-12-01&to=2026-12-10",
    );
  });
});

describe("compactBDT", () => {
  it("formats axis ticks compactly", () => {
    expect([0, 850, 1200, 12_000, 1_500_000].map(compactBDT)).toEqual(["৳0", "৳850", "৳1.2k", "৳12k", "৳1.5M"]);
  });
});

describe("dashboard labels", () => {
  it("names the hours", () => {
    expect([0, 9, 12, 23].map(hourLabel)).toEqual(["12 AM", "9 AM", "12 PM", "11 PM"]);
  });
  it("compares with the previous period, and says nothing when there is none", () => {
    expect(changePercent("150.00", "100.00")).toBe(50);
    expect(changePercent("50.00", "100.00")).toBe(-50);
    expect(changePercent("50.00", "0.00")).toBeNull();
  });
});

describe("previousRange", () => {
  it("compares a running day with the same hours of the day before", () => {
    const today = presetRange("today", NOW, WSD);
    const prev = previousRange(today, NOW);
    expect(prev.start).toEqual(presetRange("yesterday", NOW, WSD).start);
    expect(NOW.getTime() - prev.end.getTime()).toBe(24 * 3600_000);
  });
  it("compares a whole month with the calendar month before", () => {
    const last = presetRange("last_month", NOW, WSD); // November
    expect(previousRange(last, NOW)).toEqual({ start: new Date("2026-09-30T18:00:00Z"), end: new Date("2026-10-30T18:00:00Z") });
  });
});
