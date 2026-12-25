import { describe, expect, it } from "vitest";
import { dhakaIsoDay, dhakaYmd } from "@/lib/dates";

describe("dhakaIsoDay", () => {
  it("formats the Dhaka calendar day as YYYY-MM-DD (dhakaYmd is the compact form)", () => {
    // 18:30Z on 12-10 is 00:30 on 12-11 in Dhaka.
    const d = new Date("2026-12-10T18:30:00Z");
    expect(dhakaIsoDay(d)).toBe("2026-12-11");
    expect(dhakaYmd(d)).toBe("20261211");
    expect(Number.isNaN(new Date(`${dhakaIsoDay(d)}T00:00:00Z`).getTime())).toBe(false);
  });
});
