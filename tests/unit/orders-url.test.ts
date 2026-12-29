import { describe, expect, it } from "vitest";
import { ordersUrlParams, parseOrdersUrl } from "@/server/orders/schemas";

describe("Orders page URL state", () => {
  it("parses valid params and round-trips them", () => {
    const s = parseOrdersUrl({ q: " DT-2026 ", cashier: "3", method: "BKASH", status: "OPEN", page: "2", size: "50" });
    expect(s).toEqual({ search: "DT-2026", cashierId: 3, method: "BKASH", status: "OPEN", payment: null, page: 2, pageSize: 50 });
    expect(parseOrdersUrl(ordersUrlParams(s))).toEqual(s);
  });

  it("parses payment=UNPAID and ignores other values", () => {
    expect(parseOrdersUrl({ payment: "UNPAID" }).payment).toBe("UNPAID");
    expect(parseOrdersUrl({ payment: "PAID" }).payment).toBeNull();
    expect(ordersUrlParams(parseOrdersUrl({ payment: "UNPAID" }))).toEqual({ payment: "UNPAID" });
  });

  it("falls back to no filter for anything invalid", () => {
    expect(parseOrdersUrl({ cashier: "-1", method: "PAYPAL", status: "LOST", page: "0", size: "30" })).toEqual({
      search: "",
      cashierId: null,
      method: null,
      status: null,
      payment: null,
      page: 1,
      pageSize: 25,
    });
    expect(parseOrdersUrl({ q: "x".repeat(80) }).search).toHaveLength(60);
    expect(ordersUrlParams(parseOrdersUrl({}))).toEqual({});
  });
});
