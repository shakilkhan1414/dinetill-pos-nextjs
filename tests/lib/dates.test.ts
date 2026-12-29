import { describe, it, expect } from "vitest";
import { dhakaDayRange, dhakaYmd, presetRange, customRange } from "@/lib/dates";

const iso = (r: { start: Date; end: Date }) => [r.start.toISOString(), r.end.toISOString()];

describe("dates", () => {
  it("dhakaDayRange crosses UTC midnight", () => {
    expect(iso(dhakaDayRange(new Date("2026-12-10T18:30:00Z")))).toEqual([
      "2026-12-10T18:00:00.000Z",
      "2026-12-11T18:00:00.000Z",
    ]);
  });
  it("dhakaYmd", () => {
    expect(dhakaYmd(new Date("2026-12-10T18:30:00Z"))).toBe("20261211");
    expect(dhakaYmd(new Date("2026-12-10T06:00:00Z"))).toBe("20261210");
  });
  const now = new Date("2026-12-10T06:00:00Z");
  it("today/yesterday", () => {
    expect(iso(presetRange("today", now))).toEqual(["2026-12-09T18:00:00.000Z", "2026-12-10T18:00:00.000Z"]);
    expect(iso(presetRange("yesterday", now))).toEqual(["2026-12-08T18:00:00.000Z", "2026-12-09T18:00:00.000Z"]);
  });
  it("this_week starts Saturday", () => {
    const r = presetRange("this_week", now, 6);
    expect(r.start.toISOString()).toBe("2026-12-04T18:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-12-11T18:00:00.000Z");
  });
  it("this_week on the week start day itself", () => {
    const r = presetRange("this_week", new Date("2026-12-05T06:00:00Z"), 6);
    expect(r.start.toISOString()).toBe("2026-12-04T18:00:00.000Z");
  });
  it("this_week with Sunday start", () => {
    expect(presetRange("this_week", now, 0).start.toISOString()).toBe("2026-12-05T18:00:00.000Z");
  });
  it("this_month / last_month", () => {
    expect(iso(presetRange("this_month", now))).toEqual(["2026-11-30T18:00:00.000Z", "2026-12-31T18:00:00.000Z"]);
    expect(iso(presetRange("last_month", now))).toEqual(["2026-10-31T18:00:00.000Z", "2026-11-30T18:00:00.000Z"]);
  });
  it("customRange inclusive of to", () => {
    expect(iso(customRange("2026-12-01", "2026-12-10"))).toEqual([
      "2026-11-30T18:00:00.000Z",
      "2026-12-10T18:00:00.000Z",
    ]);
  });
});
