import { describe, expect, it } from "vitest";
import type { CartLine } from "@/components/pos/cart-store";
import { remainingAfterSubmit } from "@/components/pos/draft-submit";

const line = (key: string, variantId: number, quantity: number): CartLine => ({
  key,
  productId: 1,
  variantId,
  productName: "Taco",
  variantName: "5 pcs",
  unitPrice: "100.00",
  modifierIds: [],
  modifiers: [],
  note: "",
  quantity,
  itemDiscount: "",
});

describe("remainingAfterSubmit", () => {
  it("drops exactly the lines that were sent", () => {
    const sent = [line("a", 1, 2), line("b", 2, 1)];
    expect(remainingAfterSubmit(sent, sent)).toEqual([]);
  });

  it("keeps lines added while the request was in flight", () => {
    const sent = [line("a", 1, 2)];
    const current = [line("a", 1, 2), line("c", 3, 1)];
    expect(remainingAfterSubmit(current, sent)).toEqual([line("c", 3, 1)]);
  });

  it("keeps only the extra quantity of a sent line that grew", () => {
    const sent = [line("a", 1, 2)];
    expect(remainingAfterSubmit([line("a", 1, 3)], sent)).toEqual([line("a", 1, 1)]);
  });

  it("drops a sent line that was reduced or removed meanwhile", () => {
    const sent = [line("a", 1, 2), line("b", 2, 1)];
    expect(remainingAfterSubmit([line("a", 1, 1)], sent)).toEqual([]);
  });

  it("is a no-op for an empty draft", () => {
    expect(remainingAfterSubmit([], [line("a", 1, 1)])).toEqual([]);
  });
});
