import { describe, expect, it } from "vitest";
import type { ReportDefinition } from "@/server/reports/framework";
import { INVALID_RANGE_WARNING, UNKNOWN_PRESET_WARNING, parseReportParams } from "@/server/reports/params";

const def = { slug: "x", title: "X", description: "", group: "Sales", permission: "reports.sales", run: async () => ({ columns: [], rows: [], total: 0 }) } as ReportDefinition;
const NOW = new Date("2026-12-14T06:00:00Z");
const parse = (q: Record<string, string | undefined>, strict = false) => parseReportParams((k) => q[k], def, 6, NOW, strict);

describe("report page: unusable date range", () => {
  it("warns instead of silently showing today", () => {
    for (const q of [
      { preset: "custom", from: "2026-13-01", to: "2026-13-02" },
      { preset: "custom", from: "2026-12-10", to: "2026-12-01" },
      { preset: "custom", from: "2025-01-01", to: "2026-12-01" }, // over 366 days
      { preset: "custom" },
    ]) {
      const r = parse(q);
      expect(r.ok && r.value.warning).toBe(INVALID_RANGE_WARNING);
      expect(r.ok && r.value.preset).toBe("today");
    }
    const u = parse({ preset: "fortnight" });
    expect(u.ok && u.value.warning).toBe(UNKNOWN_PRESET_WARNING);
  });
  it("no warning for valid, default or explicit-today ranges", () => {
    for (const q of [{}, { preset: "today" }, { preset: "this_month" }, { preset: "custom", from: "2026-12-01", to: "2026-12-10" }]) {
      const r = parse(q);
      expect(r.ok && r.value.warning).toBeUndefined();
    }
  });
  it("the export (strict) path still returns an error, not a warning", () => {
    expect(parse({ preset: "custom", from: "x", to: "y" }, true).ok).toBe(false);
  });
});
