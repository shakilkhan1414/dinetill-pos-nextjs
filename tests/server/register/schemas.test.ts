import { describe, expect, it } from "vitest";
import {
  cashMovementInput,
  closeShiftInput,
  computeDifference,
  computeExpected,
  parseRegisterUrl,
  subtotalsByType,
  sumDenominations,
} from "@/server/register/schemas";

describe("computeExpected (binding formula)", () => {
  it("is the opening balance with no transactions", () => {
    expect(computeExpected("500", [])).toBe("500.00");
  });

  it("adds sales and deposits, subtracts refunds, expenses, purchases and withdrawals", () => {
    const txns = [
      { type: "CASH_SALE", amount: "260.00" },
      { type: "CASH_SALE", amount: "0.10" },
      { type: "CASH_REFUND", amount: "100.05" },
      { type: "CASH_EXPENSE", amount: "45.50" },
      { type: "CASH_PURCHASE", amount: "120.00" },
      { type: "DEPOSIT", amount: "1000.00" },
      { type: "WITHDRAWAL", amount: "333.33" },
    ];
    // 500 + 260.10 − 100.05 − 45.50 − 120 + 1000 − 333.33 = 1161.22
    expect(computeExpected("500.00", txns)).toBe("1161.22");
  });

  it("is exact to the paisa with many small amounts (no float drift)", () => {
    const txns = Array.from({ length: 1000 }, () => ({ type: "CASH_SALE", amount: "0.10" }));
    expect(computeExpected("0", txns)).toBe("100.00");
  });

  it("can go negative (refunds booked on a session with no sales)", () => {
    expect(computeExpected("0", [{ type: "CASH_REFUND", amount: "50" }])).toBe("-50.00");
  });

  it("accepts Decimal-like amounts", () => {
    expect(computeExpected({ toString: () => "10.00" }, [{ type: "DEPOSIT", amount: { toString: () => "5.25" } }])).toBe("15.25");
  });

  it("throws on an unknown type instead of ignoring it", () => {
    expect(() => computeExpected("0", [{ type: "MYSTERY", amount: "1" }])).toThrow(/Unknown/);
  });
});

describe("subtotals and difference", () => {
  it("sums per type with zero-filled types", () => {
    const s = subtotalsByType([
      { type: "CASH_SALE", amount: "10" },
      { type: "CASH_SALE", amount: "5.5" },
      { type: "WITHDRAWAL", amount: "2" },
    ]);
    expect(s).toEqual({
      CASH_SALE: "15.50",
      CASH_REFUND: "0.00",
      CASH_EXPENSE: "0.00",
      CASH_PURCHASE: "0.00",
      DEPOSIT: "0.00",
      WITHDRAWAL: "2.00",
    });
  });

  it("difference = counted − expected, signed", () => {
    expect(computeDifference("990", "1000.50")).toBe("-10.50");
    expect(computeDifference("1001", "1000.50")).toBe("0.50");
    expect(computeDifference("100", "100.00")).toBe("0.00");
  });
});

describe("denomination helper", () => {
  it("sums notes × counts and ignores blanks/invalid", () => {
    expect(sumDenominations({ 1000: 2, 500: "1", 20: 3, 1: 7, 5: -1, 2: "x", 10: 1.5 })).toBe("2567.00");
    expect(sumDenominations({})).toBe("0.00");
  });
});

describe("inputs", () => {
  const key = "0b8a1c56-3d2e-4f6a-9b7c-8d9e0f1a2b3c";
  it("close: counted must be money, key a uuid; blank note dropped", () => {
    expect(closeShiftInput.parse({ sessionId: 1, countedBalance: " 12.5 ", note: "  ", idempotencyKey: key })).toEqual({
      sessionId: 1,
      countedBalance: "12.5",
      note: undefined,
      idempotencyKey: key,
    });
    expect(closeShiftInput.safeParse({ sessionId: 1, countedBalance: "-1", idempotencyKey: key }).success).toBe(false);
    expect(closeShiftInput.safeParse({ sessionId: 1, countedBalance: "1.234", idempotencyKey: key }).success).toBe(false);
    expect(closeShiftInput.safeParse({ sessionId: 1, countedBalance: "1", idempotencyKey: "nope" }).success).toBe(false);
  });

  it("movement: amount > 0 and reason ≥ 3 chars", () => {
    const ok = { type: "DEPOSIT", amount: "10", reason: "Float top-up", idempotencyKey: key };
    expect(cashMovementInput.safeParse(ok).success).toBe(true);
    expect(cashMovementInput.safeParse({ ...ok, amount: "0" }).success).toBe(false);
    expect(cashMovementInput.safeParse({ ...ok, reason: " ab " }).success).toBe(false);
    expect(cashMovementInput.safeParse({ ...ok, type: "CASH_SALE" }).success).toBe(false);
  });

  it("URL state is lenient", () => {
    expect(parseRegisterUrl({ status: "OPEN", registerId: "3", page: "x", pageSize: "50", from: "2026-12-10", to: "2026-12-01" })).toEqual({
      registerId: 3,
      userId: null,
      status: "OPEN",
      from: "2026-12-10",
      to: null,
      page: 1,
      pageSize: 50,
    });
  });
});
