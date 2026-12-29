import { describe, expect, it } from "vitest";
import {
  cartReducer,
  cartStorageKey,
  createCart,
  deserializeCart,
  newIdempotencyKey,
  previewTotals,
  priceChangedNotice,
  serializeCart,
  taka,
  detailsMissing,
  toCartItems,
  toDetailsInput,
  toPlaceOrderInput,
  type Cart,
  type CartProduct,
} from "@/components/pos/cart-store";

const KEY_A = "11111111-1111-4111-8111-111111111111";
const KEY_B = "22222222-2222-4222-8222-222222222222";

const wings5: CartProduct = {
  productId: 1,
  variantId: 10,
  productName: "Crispy Chicken Wings",
  variantName: "5 pcs",
  unitPrice: "100.00",
};
const fried5: CartProduct = {
  productId: 2,
  variantId: 20,
  productName: "Chicken Fried Taco",
  variantName: "5 pcs",
  unitPrice: "120.00",
};

const add = (c: Cart, item: CartProduct) => cartReducer(c, { type: "add", item });

describe("cart reducer", () => {
  it("starts empty with the given idempotency key and dine-in defaults", () => {
    const c = createCart(KEY_A);
    expect(c.idempotencyKey).toBe(KEY_A);
    expect(c.lines).toEqual([]);
    expect(c.orderType).toBe("DINE_IN");
  });

  it("adds a new line with quantity 1", () => {
    const c = add(createCart(KEY_A), wings5);
    expect(c.lines).toHaveLength(1);
    expect(c.lines[0]).toMatchObject({ variantId: 10, quantity: 1, itemDiscount: "" });
  });

  it("merges a repeat of the same variant into the existing line", () => {
    const c = add(add(add(createCart(KEY_A), wings5), fried5), wings5);
    expect(c.lines.map((l) => [l.variantId, l.quantity])).toEqual([
      [10, 2],
      [20, 1],
    ]);
  });

  it("does not merge into a line that has an item discount", () => {
    let c = add(createCart(KEY_A), wings5);
    c = cartReducer(c, { type: "setItemDiscount", key: c.lines[0].key, amount: "10" });
    c = add(c, wings5);
    expect(c.lines).toHaveLength(2);
    expect(new Set(c.lines.map((l) => l.key)).size).toBe(2);
  });

  it("increments and decrements; quantity is capped at 99 and decrementing 1 removes the line", () => {
    let c = add(createCart(KEY_A), wings5);
    const key = c.lines[0].key;
    c = cartReducer(c, { type: "increment", key });
    expect(c.lines[0].quantity).toBe(2);
    c = cartReducer(c, { type: "decrement", key });
    expect(c.lines[0].quantity).toBe(1);
    c = cartReducer(c, { type: "decrement", key });
    expect(c.lines).toEqual([]);

    let d = add(createCart(KEY_A), wings5);
    for (let i = 0; i < 120; i++) d = cartReducer(d, { type: "increment", key: d.lines[0].key });
    expect(d.lines[0].quantity).toBe(99);
    for (let i = 0; i < 5; i++) d = add(d, wings5);
    expect(d.lines.map((l) => l.quantity)).toEqual([99, 5]);
  });

  it("removes a line", () => {
    let c = add(add(createCart(KEY_A), wings5), fried5);
    c = cartReducer(c, { type: "remove", key: c.lines[0].key });
    expect(c.lines.map((l) => l.variantId)).toEqual([20]);
  });

  it("updates order meta (type, table, customer, note)", () => {
    const c = cartReducer(createCart(KEY_A), {
      type: "setMeta",
      patch: { orderType: "TAKEAWAY", customerName: "Rafi", tableNo: "4", note: "quick" },
    });
    expect(c).toMatchObject({ orderType: "TAKEAWAY", customerName: "Rafi", tableNo: "4", note: "quick" });
  });

  it("is cleared after a successful place, with a new idempotency key", () => {
    let c = add(createCart(KEY_A), wings5);
    c = cartReducer(c, { type: "setMeta", patch: { tableNo: "7" } });
    c = cartReducer(c, { type: "placed", newKey: KEY_B });
    expect(c.lines).toEqual([]);
    expect(c.tableNo).toBe("");
    expect(c.idempotencyKey).toBe(KEY_B);
  });

  it("keeps the idempotency key across ordinary edits (retries reuse it)", () => {
    let c = add(createCart(KEY_A), wings5);
    c = cartReducer(c, { type: "increment", key: c.lines[0].key });
    c = cartReducer(c, { type: "setMeta", patch: { orderType: "TAKEAWAY" } });
    expect(c.idempotencyKey).toBe(KEY_A);
  });

  it("a manual clear also starts a new key", () => {
    const c = cartReducer(add(createCart(KEY_A), wings5), { type: "clear", newKey: KEY_B });
    expect(c.lines).toEqual([]);
    expect(c.idempotencyKey).toBe(KEY_B);
  });
});

describe("add-ons and item notes in the cart", () => {
  const cheese: CartProduct = { ...wings5, unitPrice: "130.00", modifierIds: [7], modifiers: [{ group: "Extras", name: "Cheese", price: "30.00" }] };

  it("keeps the same size with other add-ons or another note on its own line", () => {
    let c = add(add(createCart(KEY_A), wings5), cheese);
    c = add(c, { ...cheese, note: "well done" });
    c = add(c, { ...cheese, note: " well done " });
    expect(c.lines.map((l) => [l.unitPrice, l.note, l.quantity])).toEqual([
      ["100.00", "", 1],
      ["130.00", "", 1],
      ["130.00", "well done", 2],
    ]);
    expect(toCartItems(c.lines)[2]).toMatchObject({ variantId: 10, quantity: 2, modifierIds: [7], note: "well done" });
  });

  it("an edited line merges into its twin and keeps its key otherwise", () => {
    let c = add(add(createCart(KEY_A), wings5), cheese);
    const [plain, withCheese] = c.lines;
    c = cartReducer(c, { type: "editLine", key: plain.key, item: { ...wings5, note: "no sauce" }, quantity: 3 });
    expect(c.lines[0]).toMatchObject({ key: plain.key, note: "no sauce", quantity: 3 });
    c = cartReducer(c, { type: "editLine", key: plain.key, item: cheese, quantity: 3 });
    expect(c.lines).toHaveLength(1);
    expect(c.lines[0]).toMatchObject({ key: withCheese.key, quantity: 4 });
  });

  it("adds several at once, up to the limit of a line", () => {
    const c = cartReducer(createCart(KEY_A), { type: "add", item: wings5, quantity: 250 });
    expect(c.lines[0].quantity).toBe(99);
  });
});

describe("cart serialisation", () => {
  it("uses a per-user storage key", () => {
    expect(cartStorageKey(42)).toBe("dinetill.cart.42");
  });

  it("a placed / cleared cart is restored empty (reload after clear does not resurrect lines)", () => {
    const placed = cartReducer(add(createCart(KEY_A), wings5), { type: "clear", newKey: KEY_B });
    const back = deserializeCart(serializeCart(placed), "44444444-4444-4444-8444-444444444444");
    expect(back.lines).toEqual([]);
    expect(back.idempotencyKey).toBe(KEY_B);
  });

  it("round-trips lines, meta and the idempotency key", () => {
    let c = add(add(createCart(KEY_A), wings5), fried5);
    c = cartReducer(c, { type: "setMeta", patch: { tableNo: "3", customerName: "Nila" } });
    const back = deserializeCart(serializeCart(c), KEY_B);
    expect(back).toEqual(c);
    expect(back.idempotencyKey).toBe(KEY_A);
    // a line added after restore gets a fresh key
    const more = cartReducer(back, { type: "increment", key: back.lines[0].key });
    const next = add(more, wings5);
    expect(new Set(next.lines.map((l) => l.key)).size).toBe(next.lines.length);
  });

  it("falls back to a fresh cart for missing or corrupt data", () => {
    expect(deserializeCart(null, KEY_B)).toEqual(createCart(KEY_B));
    expect(deserializeCart("{not json", KEY_B)).toEqual(createCart(KEY_B));
    expect(deserializeCart(JSON.stringify({ v: 1, lines: [] }), KEY_B)).toEqual(createCart(KEY_B));
    expect(deserializeCart(JSON.stringify({ ...createCart("not-a-uuid") }), KEY_B)).toEqual(createCart(KEY_B));
  });
});

describe("cart export and preview", () => {
  it("builds the place-order payload", () => {
    let c = add(add(createCart(KEY_A), wings5), wings5);
    c = cartReducer(c, { type: "setMeta", patch: { orderType: "TAKEAWAY", customerName: " Rafi ", tableNo: "" } });
    expect(toPlaceOrderInput(c)).toEqual({
      idempotencyKey: KEY_A,
      orderType: "TAKEAWAY",
      tableId: null,
      customerId: null,
      customerName: "Rafi",
      items: [{ variantId: 10, quantity: 2 }],
    });
  });

  it("sends only what the order type uses", () => {
    const typed = { ...createCart(KEY_A), tableId: 3, tableNo: "T3", deliveryAddress: "House 4", deliveryCharge: "60", customerPhone: "01711000000" };
    expect(toDetailsInput({ ...typed, orderType: "DINE_IN" })).toMatchObject({ tableId: 3, tableNo: "T3", deliveryAddress: undefined, deliveryCharge: undefined });
    expect(toDetailsInput({ ...typed, orderType: "DELIVERY" })).toMatchObject({ tableId: null, tableNo: undefined, deliveryAddress: "House 4", deliveryCharge: "60" });
    expect(toDetailsInput({ ...typed, orderType: "TAKEAWAY" })).toMatchObject({ tableId: null, deliveryAddress: undefined, customerPhone: "01711000000" });
  });

  it("asks for a phone and an address before a delivery can go", () => {
    const d = { ...createCart(KEY_A), orderType: "DELIVERY" as const };
    expect(detailsMissing(d)).toMatch(/phone/);
    expect(detailsMissing({ ...d, customerPhone: "017" })).toMatch(/address/);
    expect(detailsMissing({ ...d, customerPhone: "017", deliveryAddress: "House 4" })).toBeNull();
    expect(detailsMissing(createCart(KEY_A))).toBeNull();
  });

  it("previews totals with the shared pricing engine", () => {
    let c = add(add(add(createCart(KEY_A), wings5), wings5), fried5);
    c = cartReducer(c, { type: "setItemDiscount", key: c.lines[1].key, amount: "20" });
    const p = previewTotals(c.lines, { taxEnabled: true, taxRate: "5", taxInclusive: false, totalRounding: 1 });
    expect(p.error).toBeNull();
    expect(p.totals?.subtotal).toBe("300.00");
    expect(p.totals?.taxAmount).toBe("15.00");
    expect(p.totals?.total).toBe("315.00");
  });

  it("reports a pricing error instead of throwing", () => {
    let c = add(createCart(KEY_A), wings5);
    c = cartReducer(c, { type: "setItemDiscount", key: c.lines[0].key, amount: "500" });
    const p = previewTotals(c.lines, { taxEnabled: false, taxRate: "0", taxInclusive: false, totalRounding: 0 });
    expect(p.totals).toBeNull();
    expect(p.error).toMatch(/more than the line/);
  });
});

describe("helpers", () => {
  it("makes RFC 4122 v4 keys without needing a secure context", () => {
    const a = newIdempotencyKey();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(newIdempotencyKey()).not.toBe(a);
    expect(deserializeCart(serializeCart(createCart(a)), KEY_B).idempotencyKey).toBe(a);
  });

  it("formats taka compactly for the till", () => {
    expect(taka("100.00")).toBe("৳100");
    expect(taka("99.50")).toBe("৳99.50");
    expect(taka("12500.00")).toBe("৳12,500");
    expect(taka("-5.00")).toBe("-৳5");
  });
});

describe("idempotency key after a failed place attempt", () => {
  const KEY_C = "33333333-3333-4333-8333-333333333333";

  it("an unchanged retry keeps the attempted key", () => {
    let c = add(createCart(KEY_A), wings5);
    c = cartReducer(c, { type: "attempted", nextKey: KEY_B });
    expect(c.idempotencyKey).toBe(KEY_A);
    expect(toPlaceOrderInput(c).idempotencyKey).toBe(KEY_A);
    // a second attempt (retry) with no edits in between still uses the same key
    c = cartReducer(c, { type: "attempted", nextKey: KEY_C });
    expect(c.idempotencyKey).toBe(KEY_A);
  });

  it.each([
    ["add", (c: Cart) => cartReducer(c, { type: "add", item: fried5 })],
    ["increment", (c: Cart) => cartReducer(c, { type: "increment", key: c.lines[0].key })],
    ["decrement", (c: Cart) => cartReducer(c, { type: "decrement", key: c.lines[0].key })],
    ["remove", (c: Cart) => cartReducer(c, { type: "remove", key: c.lines[0].key })],
    ["setItemDiscount", (c: Cart) => cartReducer(c, { type: "setItemDiscount", key: c.lines[0].key, amount: "5" })],
    ["editLine", (c: Cart) => cartReducer(c, { type: "editLine", key: c.lines[0].key, item: fried5, quantity: 2 })],
    ["setMeta", (c: Cart) => cartReducer(c, { type: "setMeta", patch: { tableNo: "9" } })],
  ])("rotates the key when the cart changes after an attempt (%s)", (_name, mutate) => {
    let c = add(createCart(KEY_A), wings5);
    c = cartReducer(c, { type: "attempted", nextKey: KEY_B });
    c = mutate(c);
    expect(c.idempotencyKey).toBe(KEY_B);
    // further edits keep the new key until the next attempt
    c = cartReducer(c, { type: "add", item: wings5 });
    expect(c.idempotencyKey).toBe(KEY_B);
  });

  it("does not rotate on edits that happen without an attempt", () => {
    let c = add(createCart(KEY_A), wings5);
    c = cartReducer(c, { type: "setMeta", patch: { tableNo: "9" } });
    expect(c.idempotencyKey).toBe(KEY_A);
  });

  it("keeps the attempt marker across serialise/deserialise", () => {
    let c = add(createCart(KEY_A), wings5);
    c = cartReducer(c, { type: "attempted", nextKey: KEY_B });
    const back = deserializeCart(serializeCart(c), KEY_C);
    expect(back.idempotencyKey).toBe(KEY_A);
    expect(cartReducer(back, { type: "increment", key: back.lines[0].key }).idempotencyKey).toBe(KEY_B);
  });

  it("success clears the attempt marker", () => {
    let c = add(createCart(KEY_A), wings5);
    c = cartReducer(c, { type: "attempted", nextKey: KEY_B });
    c = cartReducer(c, { type: "placed", newKey: KEY_C });
    c = add(c, wings5);
    expect(c.idempotencyKey).toBe(KEY_C);
  });
});

describe("previewTotals with a campaign", () => {
  const settings = { taxEnabled: false, taxRate: "0", taxInclusive: false, totalRounding: 0 as const };
  const lines = [{ productId: 1, unitPrice: "150.00", quantity: 2, itemDiscount: "" }];
  it("takes the campaign off each unit", () => {
    const { totals } = previewTotals(lines, settings, undefined, "DINE_IN", () => "15.00");
    expect(totals?.total).toBe("270.00");
  });
});

describe("campaign changes at the till", () => {
  it("drops a typed discount without giving a retried order a new key", () => {
    let cart = createCart("11111111-1111-4111-8111-111111111111");
    cart = cartReducer(cart, { type: "setMeta", patch: { discountValue: "5" } });
    cart = cartReducer(cart, { type: "attempted", nextKey: "22222222-2222-4222-8222-222222222222" });
    const next = cartReducer(cart, { type: "dropDiscount" });
    expect([next.discountValue, next.idempotencyKey]).toEqual(["", cart.idempotencyKey]);
  });
  it("tells the cashier when the server price differs from the one shown", () => {
    expect(priceChangedNotice("500.00", "1000.00")).toBe("Price changed: now ৳1,000 (was ৳500)");
    expect(priceChangedNotice("500.00", "500.00")).toBeNull();
    expect(priceChangedNotice(undefined, "500.00")).toBeNull();
  });
});
