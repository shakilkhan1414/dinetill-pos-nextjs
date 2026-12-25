import { describe, expect, it } from "vitest";
import { slugify } from "@/lib/slug";

describe("slugify", () => {
  it("lowercases and dashes", () => expect(slugify("Chicken Steamed Momo!")).toBe("chicken-steamed-momo"));
  it("falls back to item", () => {
    expect(slugify("  ")).toBe("item");
    expect(slugify("!!!")).toBe("item");
  });
  it("caps at 80 without trailing dash", () => {
    const s = slugify("a ".repeat(100));
    expect(s.length).toBeLessThanOrEqual(80);
    expect(s.endsWith("-")).toBe(false);
  });
});
