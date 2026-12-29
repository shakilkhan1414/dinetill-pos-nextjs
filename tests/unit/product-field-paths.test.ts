import { describe, expect, it } from "vitest";
import { isRenderedProductField } from "@/components/admin/product-field-paths";

describe("isRenderedProductField", () => {
  it("accepts rendered paths", () => {
    for (const k of ["name", "categoryId", "variants", "variants.0.name", "variants.12.sku", "variants.1.price"]) {
      expect(isRenderedProductField(k)).toBe(true);
    }
  });
  it("rejects unrendered paths", () => {
    for (const k of ["slug", "sku", "_", "id", "isPopular", "variants.0.isActive", "variants.x.name"]) {
      expect(isRenderedProductField(k)).toBe(false);
    }
  });
});
