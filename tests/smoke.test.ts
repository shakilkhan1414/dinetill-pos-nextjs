import { describe, expect, it } from "vitest";
import theme from "@/theme/theme";

describe("brand theme", () => {
  it("uses the teal primary", () => {
    expect(theme.palette.primary.main).toBe("#0B7C70");
  });
  it("keeps the warm accent, and rounds corners", () => {
    expect(theme.palette.secondary.main).toBe("#F58A3C");
    expect(Number(theme.shape.borderRadius)).toBeGreaterThan(0);
  });
  it("has a light and a dark scheme", () => {
    expect(Object.keys((theme as { colorSchemes?: object }).colorSchemes ?? {}).sort()).toEqual(["dark", "light"]);
  });
});
