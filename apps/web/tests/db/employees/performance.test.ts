import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { customRange } from "@/lib/dates";
import { loadAuthUser } from "@/lib/rbac/check";
import type { AuthUser } from "@/lib/auth/login";
import { getDashboard } from "@/server/analytics/dashboard";
import { getEmployeePerformance, performanceCsv } from "@/server/employees/performance";
import { createFixtures } from "../fixtures/orders";
import { resetTestDb } from "../reset";

const at = (ymd: string, hhmm = "12:00") => new Date(`${ymd}T${hhmm}:00+06:00`);
const fx = createFixtures(prisma);
let admin: AuthUser;
let manager: AuthUser;
let cashier: AuthUser;
const range = customRange("2026-11-02", "2026-11-04");
const items = (refundedQty = 0) => [
  { productSlug: "chicken-steamed-momo", variantName: "5 pcs", quantity: 2, refundedQty, unitCost: "30" },
  { productSlug: "coke-250ml", variantName: "250ml", quantity: 1, unitCost: "25" },
];
const load = async (u: string) => (await loadAuthUser(await fx.userId(u), prisma))!;

beforeAll(async () => {
  await resetTestDb();
  admin = await load("admin");
  manager = await load("manager");
  cashier = await load("cashier");
  const o1 = await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-02"), items: items() });
  await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-03"), paymentStatus: "PARTIALLY_REFUNDED", items: items(1), orderDiscountAmount: "10" });
  await fx.order({ cashierId: manager.id, completedAt: at("2026-11-03", "23:30"), items: items() });
  await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-04"), status: "CANCELLED", items: items() });
  await fx.order({ cashierId: cashier.id, completedAt: null, paymentStatus: "UNPAID", status: "PENDING", items: items() });
  await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-20"), items: items() }); // outside range
  await fx.refund(o1.id, "40", at("2026-11-03"), manager.id);
  const cancelled = await prisma.order.findFirstOrThrow({ where: { cashierId: cashier.id, status: "CANCELLED" } });
  await prisma.order.update({ where: { id: cancelled.id }, data: { cancelledAt: at("2026-11-04"), cancelledById: manager.id } });
  const s = await fx.openSession(cashier.id, at("2026-11-02", "09:00"));
  await prisma.cashRegisterSession.update({
    where: { id: s.id },
    data: { status: "CLOSED", closedAt: at("2026-11-02", "20:00"), closedById: cashier.id, difference: "-15.50", expectedBalance: "100", countedBalance: "84.50" },
  });
});
afterAll(async () => {
  await fx.cleanup();
  await resetTestDb();
});

describe("getEmployeePerformance", () => {
  it("matches the dashboard byEmployee for the same range", async () => {
    const perf = await getEmployeePerformance(prisma, admin, range);
    const dash = await getDashboard(prisma, admin, range);
    expect(perf.rows.map((r) => ({ userId: r.userId, name: r.name, orders: r.orders, sales: r.sales, pieces: r.pieces }))).toEqual(
      dash.series.byEmployee,
    );
    expect(perf.rows.reduce((n, r) => n + r.orders, 0)).toBe(3); // cancelled, unpaid and out-of-range excluded
  });

  it("computes averages, discounts, refunds, voids, cash difference and the Dhaka daily series", async () => {
    const perf = await getEmployeePerformance(prisma, admin, range);
    const c = perf.rows.find((r) => r.userId === cashier.id)!;
    expect(c.orders).toBe(2);
    expect(c.discounts).toBe("10.00");
    expect(c.cashDifference).toBe("-15.50");
    expect(c.daily.map((d) => d.date)).toEqual(["2026-11-02", "2026-11-03"]);
    expect(Number(c.avgOrderValue)).toBeCloseTo(Number(c.sales) / 2, 2);
    expect(c.refundCount).toBe(0);
    const m = perf.rows.find((r) => r.userId === manager.id)!;
    expect(m.refundCount).toBe(1);
    expect(m.refundAmount).toBe("40.00");
    expect(m.voids).toBe(1);
    expect(m.daily).toEqual([{ date: "2026-11-03", sales: m.sales, orders: 1 }]); // 23:30 Dhaka stays on 11-03
  });

  it("hides cash difference from a manager", async () => {
    const perf = await getEmployeePerformance(prisma, manager, range);
    expect(perf.financial).toBe(false);
    expect(perf.rows.every((r) => !("cashDifference" in r))).toBe(true);
    expect(performanceCsv(perf)).not.toMatch(/Cash difference/);
    expect(performanceCsv(await getEmployeePerformance(prisma, admin, range))).toMatch(/Cash difference/);
  });

  it("requires employees.manage and is branch-scoped", async () => {
    await expect(getEmployeePerformance(prisma, cashier, range)).rejects.toMatchObject({ name: "ForbiddenError" });
    const other = await getEmployeePerformance(prisma, { ...admin, branchId: admin.branchId + 999 }, range);
    expect(other.rows).toEqual([]);
  });
});
