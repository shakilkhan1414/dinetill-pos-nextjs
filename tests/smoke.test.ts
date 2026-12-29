import { describe, expect, it } from "vitest";
import theme from "@/theme/theme";

describe("brand theme", () => {
  it("uses the brand red primary", () => {
    expect(theme.palette.primary.main).toBe("#B23A28");
  });
  it("uses the saffron secondary, cream background, charcoal text and 14px radius", () => {
    expect(theme.palette.secondary.main).toBe("#E8A33D");
    expect(theme.palette.background.default).toBe("#FBF6EE");
    expect(theme.palette.text.primary).toBe("#2B2523");
    expect(theme.shape.borderRadius).toBe(14);
  });
});
