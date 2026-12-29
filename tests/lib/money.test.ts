import { describe, it, expect } from "vitest";
import { roundMoney, roundToStep, formatBDT, toDecimal } from "@/lib/money";

describe("money", () => {
  it("toDecimal", () => expect(toDecimal("1.5").toString()).toBe("1.5"));
  it("roundMoney half up", () => {
    expect(roundMoney("10.005").toString()).toBe("10.01");
  });
  it("roundToStep", () => {
    expect(roundToStep("321.40", 1).toString()).toBe("321");
    expect(roundToStep("322.5", 1).toString()).toBe("323");
    expect(roundToStep("322", 5).toString()).toBe("320");
    expect(roundToStep("323", 5).toString()).toBe("325");
    expect(roundToStep("321.4", 0).toString()).toBe("321.4");
  });
  it("formatBDT", () => {
    expect(formatBDT("1250")).toBe("৳1,250.00");
    expect(formatBDT("1250", { symbol: "Tk" })).toBe("Tk 1,250.00");
    expect(formatBDT("1234567.5")).toBe("৳1,234,567.50");
    expect(formatBDT("-50")).toBe("-৳50.00");
    expect(formatBDT("0")).toBe("৳0.00");
  });
});
