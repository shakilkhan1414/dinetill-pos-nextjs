import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { customRange } from "@/lib/dates";
import type { AuthUser } from "@/lib/auth/login";
import { loadAuthUser } from "@/lib/rbac/check";
import { getDashboard } from "@/server/analytics/dashboard";
import { getItemSalesReport, type ItemSalesReport } from "@/server/reports/item-sales";
import { createFixtures } from "../fixtures/orders";

// Every scenario lives on its own Dhaka day in March 2025, far from every
// other fixture day, so assertions are exact without global counts.
const at = (ymd: string, hhmm = "12:00") => new Date(`${ymd}T${hhmm}:00+06:00`);
const day = (ymd: string) => customRange(ymd, ymd);

const D1 = "2025-03-10"; // owner example
const D_MIDNIGHT = "2025-03-14"; // 18:30Z on this date = 00:30 Dhaka next day
const D_SALE = "2025-03-20"; // RF5 sale day
const D_REFUND = "2025-03-21"; // RF5 refund day

const fx = createFixtures(prisma);
let admin: AuthUser;
let cashier: AuthUser;
const BRANCH2_CODE = `T5R${Date.now()}`;

const chicken5 = (quantity: number, refundedQty = 0) => ({
  productSlug: "crispy-chicken-wings",
  variantName: "5 pcs",
  quantity,
  refundedQty,
});
const beef8 = (quantity: number) => ({ productSlug: "crispy-beef-bites", variantName: "8 pcs", quantity });
const coke = (quantity: number) => ({ productSlug: "coke-250ml", variantName: "250ml", quantity });

const row = (r: ItemSalesReport, productName: string, variantName: string) =>
  r.products.find((p) => p.productName === productName && p.variantName === variantName);

let rf5ChickenItemId: number;

beforeAll(async () => {
  admin = (await loadAuthUser(await fx.userId("admin"), prisma))!;
  cashier = (await loadAuthUser(await fx.userId("cashier"), prisma))!;

  // D1: A = Chicken 5 pcs ×2 + Coke, B = Chicken 5 pcs ×2, C = Beef 8 pcs ×1.
  await fx.order({ cashierId: cashier.id, completedAt: at(D1, "11:00"), items: [chicken5(2), coke(1)] });
  await fx.order({ cashierId: cashier.id, completedAt: at(D1, "12:00"), items: [chicken5(2)] });
  await fx.order({ cashierId: admin.id, completedAt: at(D1, "13:00"), items: [beef8(1)] });
  // Excluded on D1: cancelled, unpaid, other branch.
  await fx.order({ cashierId: cashier.id, completedAt: at(D1, "14:00"), status: "CANCELLED", items: [chicken5(3)] });
  await fx.order({
    cashierId: cashier.id,
    completedAt: at(D1, "15:00"),
    status: "SERVED",
    paymentStatus: "UNPAID",
    items: [chicken5(3)],
  });
  const b2 = await fx.branch(BRANCH2_CODE);
  await fx.order({ branchId: b2.branchId, cashierId: cashier.id, completedAt: at(D1, "16:00"), items: [chicken5(7)] });

  // Dhaka midnight: 18:30Z on D_MIDNIGHT is 00:30 on the next Dhaka day.
  await fx.order({
    cashierId: cashier.id,
    completedAt: new Date(`${D_MIDNIGHT}T18:30:00Z`),
    items: [chicken5(1)],
  });

  // RF5: sold on D_SALE (Chicken 5 pcs ×2 + Coke), 1 Chicken refunded on D_REFUND.
  const sale = await fx.order({
    cashierId: cashier.id,
    completedAt: at(D_SALE),
    paymentStatus: "PARTIALLY_REFUNDED",
    items: [chicken5(2, 1), coke(1)],
  });
  rf5ChickenItemId = sale.items.find((i) => i.productName === "Crispy Chicken Wings")!.id;
  await fx.refund(sale.id, "100.00", at(D_REFUND, "10:00"), admin.id, undefined, [
    { orderItemId: rf5ChickenItemId, quantity: 1, amount: "100.00" },
  ]);
});

afterAll(async () => {
  await fx.cleanup();
});

describe("getItemSalesReport — owner example", () => {
  it("counts pieces per product/variant: 2 orders × (5 pcs ×2) = 20, Beef 8 pcs ×1 = 8", async () => {
    const r = await getItemSalesReport(prisma, admin, day(D1));
    expect(row(r, "Crispy Chicken Wings", "5 pcs")).toMatchObject({
      categoryName: "Crispy Bites",
      countsPieces: true,
      piecesPerUnit: 5,
      orders: 2,
      quantity: 4,
      refundedQty: 0,
      netQuantity: 4,
      pieces: 20,
      grossRevenue: "400.00",
      refunds: "0.00",
      netRevenue: "400.00",
    });
    expect(row(r, "Crispy Beef Bites", "8 pcs")).toMatchObject({ orders: 1, quantity: 1, pieces: 8, grossRevenue: "200.00" });
    expect(r.totals).toMatchObject({
      orders: 3,
      grossSales: "660.00",
      discounts: "0.00",
      refunds: "0.00",
      netSales: "660.00",
      piecesSold: 28,
    });
  });

  it("counts other items in revenue with 0 pieces", async () => {
    const r = await getItemSalesReport(prisma, admin, day(D1));
    expect(row(r, "Coke 250ml", "250ml")).toMatchObject({
      countsPieces: false,
      orders: 1,
      quantity: 1,
      pieces: 0,
      grossRevenue: "60.00",
      netRevenue: "60.00",
    });
    expect(r.products).toHaveLength(3);
  });

  it("excludes cancelled, unpaid and other-branch orders", async () => {
    const r = await getItemSalesReport(prisma, admin, day(D1));
    expect(row(r, "Crispy Chicken Wings", "5 pcs")!.quantity).toBe(4);
    expect(r.totals.orders).toBe(3);
  });

  it("rolls up by category (distinct orders, pieces, revenue)", async () => {
    const r = await getItemSalesReport(prisma, admin, day(D1));
    expect(r.categories).toEqual([
      expect.objectContaining({ categoryName: "Crispy Bites", orders: 3, quantity: 5, pieces: 28, grossRevenue: "600.00", netRevenue: "600.00" }),
      expect.objectContaining({ categoryName: "Drinks", orders: 1, quantity: 1, pieces: 0, grossRevenue: "60.00", netRevenue: "60.00" }),
    ]);
  });

  it("ranks best sellers by pieces (piece items only) and by net revenue", async () => {
    const r = await getItemSalesReport(prisma, admin, day(D1));
    expect(r.bestByPieces.map((p) => [p.productName, p.pieces])).toEqual([
      ["Crispy Chicken Wings", 20],
      ["Crispy Beef Bites", 8],
    ]);
    expect(r.bestByRevenue.map((p) => [p.productName, p.netRevenue])).toEqual([
      ["Crispy Chicken Wings", "400.00"],
      ["Crispy Beef Bites", "200.00"],
      ["Coke 250ml", "60.00"],
    ]);
  });

  it("slow movers are the 5 sellable variants with the lowest net quantity, zero-sales included", async () => {
    const r = await getItemSalesReport(prisma, admin, day(D1));
    expect(r.slowMovers).toHaveLength(5);
    for (const s of r.slowMovers) expect(s.netQuantity).toBe(0);
    const names = r.slowMovers.map((s) => `${s.productName}|${s.variantName}`);
    expect(names).not.toContain("Crispy Chicken Wings|5 pcs");
    expect(names).not.toContain("Crispy Beef Bites|8 pcs");
    // A seeded sellable variant never sold on D1 appears (zero-sales products count).
    const sellable = await prisma.productVariant.count({
      where: { id: { in: r.slowMovers.map((s) => s.variantId) }, deletedAt: null, isActive: true },
    });
    expect(sellable).toBe(5);
  });

  it("matches the dashboard's pieces and gross sales for the same day", async () => {
    const r = await getItemSalesReport(prisma, admin, day(D1));
    const d = await getDashboard(prisma, admin, day(D1), at(D1));
    expect(r.totals.piecesSold).toBe(d.kpis.piecesSold);
    expect(r.totals.grossSales).toBe(d.kpis.totalSales);
    expect(r.totals.netSales).toBe(d.kpis.netSales);
  });

  it("reports the Dhaka range as inclusive YYYY-MM-DD days", async () => {
    const r = await getItemSalesReport(prisma, admin, customRange(D1, "2025-03-11"));
    expect(r.range).toMatchObject({ from: D1, to: "2025-03-11" });
  });
});

describe("getItemSalesReport — Dhaka midnight", () => {
  it("an order completed at 18:30Z belongs to the next Dhaka day", async () => {
    const before = await getItemSalesReport(prisma, admin, day(D_MIDNIGHT));
    const after = await getItemSalesReport(prisma, admin, day("2025-03-15"));
    expect(before.totals.orders).toBe(0);
    expect(before.products).toEqual([]);
    expect(after.totals).toMatchObject({ orders: 1, piecesSold: 5, grossSales: "100.00" });
  });
});

describe("getItemSalesReport — RF5 refund on a later day", () => {
  /*
   * RF5 (documented semantics): pieces are NET of refundedQty and stay on the
   * SALE day (orders are dated by completedAt), while refund money is dated by
   * Refund.createdAt. So the sale day shows 1 net plate (5 pcs) with no refund
   * money; the refund day shows a Chicken row with only refunds (net revenue
   * −100) and no pieces; the two-day range nets both.
   */
  it("sale day keeps the (net) pieces and the full gross, no refund money", async () => {
    const r = await getItemSalesReport(prisma, admin, day(D_SALE));
    expect(row(r, "Crispy Chicken Wings", "5 pcs")).toMatchObject({
      orders: 1,
      quantity: 2,
      refundedQty: 1,
      netQuantity: 1,
      pieces: 5,
      grossRevenue: "200.00",
      refunds: "0.00",
      netRevenue: "200.00",
    });
    expect(r.totals).toMatchObject({ orders: 1, grossSales: "260.00", refunds: "0.00", netSales: "260.00", piecesSold: 5 });
  });

  it("refund day shows the refund and reduced net revenue, but no pieces", async () => {
    const r = await getItemSalesReport(prisma, admin, day(D_REFUND));
    expect(row(r, "Crispy Chicken Wings", "5 pcs")).toMatchObject({
      orders: 0,
      quantity: 0,
      pieces: 0,
      grossRevenue: "0.00",
      refunds: "100.00",
      netRevenue: "-100.00",
    });
    expect(r.totals).toMatchObject({ orders: 0, grossSales: "0.00", refunds: "100.00", netSales: "-100.00", piecesSold: 0 });
    expect(r.categories).toEqual([
      expect.objectContaining({ categoryName: "Crispy Bites", refunds: "100.00", netRevenue: "-100.00", pieces: 0 }),
    ]);
    // Refund-only rows are not "best sellers".
    expect(r.bestByPieces).toEqual([]);
    expect(r.bestByRevenue).toEqual([]);
  });

  it("the two-day range nets sale and refund, matching the dashboard", async () => {
    const range = customRange(D_SALE, D_REFUND);
    const r = await getItemSalesReport(prisma, admin, range);
    expect(row(r, "Crispy Chicken Wings", "5 pcs")).toMatchObject({
      orders: 1,
      quantity: 2,
      refundedQty: 1,
      pieces: 5,
      grossRevenue: "200.00",
      refunds: "100.00",
      netRevenue: "100.00",
    });
    expect(r.totals).toMatchObject({ grossSales: "260.00", refunds: "100.00", netSales: "160.00", piecesSold: 5 });
    const d = await getDashboard(prisma, admin, range, at(D_REFUND));
    expect(r.totals.piecesSold).toBe(d.kpis.piecesSold);
    expect(r.totals.refunds).toBe(d.kpis.refunds);
    expect(r.totals.netSales).toBe(d.kpis.netSales);
  });
});

describe("getItemSalesReport — snapshot names equal only under the collation", () => {
  // Order X: one "Crispy Chicken Wings" line; order Y: the same line twice, one of
  // them snapshotted as "CRISPY CHICKEN WINGS" (a case-only rename). The names are
  // one group under the column collation, so the row counts 2 distinct orders —
  // the hash-keyed fast path must not sum 2 + 1 = 3 (it falls back).
  const D_CASE = "2025-03-26";

  beforeAll(async () => {
    await fx.order({ cashierId: cashier.id, completedAt: at(D_CASE, "11:00"), items: [chicken5(1)] });
    const y = await fx.order({ cashierId: cashier.id, completedAt: at(D_CASE, "12:00"), items: [chicken5(1), chicken5(2)] });
    await prisma.orderItem.update({ where: { id: y.items[1].id }, data: { productName: "CRISPY CHICKEN WINGS" } });
  });

  it("counts distinct orders once per collation group (product and category rows)", async () => {
    const r = await getItemSalesReport(prisma, admin, day(D_CASE));
    const chicken = r.products.filter((p) => p.productName.toLowerCase() === "crispy chicken wings" && p.variantName === "5 pcs");
    expect(chicken).toHaveLength(1);
    expect(chicken[0]).toMatchObject({ orders: 2, quantity: 4, pieces: 20, grossRevenue: "400.00" });
    expect(r.categories).toEqual([expect.objectContaining({ categoryName: "Crispy Bites", orders: 2, pieces: 20 })]);
    expect(r.totals).toMatchObject({ orders: 2, piecesSold: 20 });
  });

  it("without a case-only variant the fast path gives the same distinct counts", async () => {
    const r = await getItemSalesReport(prisma, admin, day(D1));
    expect(row(r, "Crispy Chicken Wings", "5 pcs")).toMatchObject({ orders: 2, quantity: 4 });
    expect(r.categories.find((c) => c.categoryName === "Crispy Bites")).toMatchObject({ orders: 3 });
  });
});

describe("getItemSalesReport — collation-exact fast path and partial recount", () => {
  // Names equal under utf8mb4_unicode_ci PAD SPACE: lower case, upper case and a
  // trailing space all fall in ONE group. The key is collation-exact, so distinct
  // order counts stay exact (order A: one line; order B: two lines of one order
  // under two spellings; order C: a third spelling), and rows that were not
  // renamed (Beef) keep their own exact counts next to the merged row.
  const D_EXACT = "2025-03-27";

  beforeAll(async () => {
    const a = await fx.order({ cashierId: cashier.id, completedAt: at(D_EXACT, "10:00"), items: [chicken5(1), beef8(1)] });
    const b = await fx.order({ cashierId: cashier.id, completedAt: at(D_EXACT, "11:00"), items: [chicken5(2), chicken5(1), beef8(2)] });
    const c = await fx.order({ cashierId: cashier.id, completedAt: at(D_EXACT, "12:00"), items: [chicken5(3)] });
    await prisma.orderItem.update({ where: { id: b.items[0].id }, data: { productName: "crispy chicken wings" } });
    await prisma.orderItem.update({ where: { id: b.items[1].id }, data: { productName: "CRISPY CHICKEN WINGS " } });
    await prisma.orderItem.update({ where: { id: c.items[0].id }, data: { productName: "Crispy Chicken Wings  " } });
    void a;
  });

  it("counts each order once per collation group and leaves other rows exact", async () => {
    const r = await getItemSalesReport(prisma, admin, day(D_EXACT));
    const chicken = r.products.filter((p) => p.productName.trim().toLowerCase() === "crispy chicken wings" && p.variantName === "5 pcs");
    expect(chicken).toHaveLength(1);
    expect(chicken[0]).toMatchObject({ orders: 3, quantity: 7, pieces: 35, grossRevenue: "700.00" });
    expect(row(r, "Crispy Beef Bites", "8 pcs")).toMatchObject({ orders: 2, quantity: 3, pieces: 24 });
    expect(r.categories).toEqual([expect.objectContaining({ categoryName: "Crispy Bites", orders: 3, pieces: 59 })]);
    expect(r.totals).toMatchObject({ orders: 3, piecesSold: 59 });
  });

  it("agrees with a plain GROUP BY on the column collation", async () => {
    const r = await getItemSalesReport(prisma, admin, day(D_EXACT));
    const plain = await prisma.$queryRaw<{ orders: bigint; quantity: unknown }[]>`
      SELECT COUNT(DISTINCT oi.orderId) AS orders, SUM(oi.quantity) AS quantity
      FROM \`OrderItem\` oi JOIN \`Order\` o ON o.id = oi.orderId
      WHERE o.completedAt >= ${day(D_EXACT).start} AND o.completedAt < ${day(D_EXACT).end} AND oi.variantName = '5 pcs'
      GROUP BY oi.productName, oi.variantName`;
    expect(plain).toHaveLength(1);
    const chicken = r.products.find((p) => p.productName.trim().toLowerCase() === "crispy chicken wings")!;
    expect(chicken.orders).toBe(Number(plain[0].orders));
    expect(chicken.quantity).toBe(Number(plain[0].quantity));
  });
});

describe("getItemSalesReport — permission", () => {
  it("requires reports.sales inside the service", async () => {
    const { ForbiddenError } = await import("@/lib/rbac/check");
    const noPerm: AuthUser = { ...admin, permissions: admin.permissions.filter((p) => p !== "reports.sales") };
    await expect(getItemSalesReport(prisma, noPerm, day(D1))).rejects.toBeInstanceOf(ForbiddenError);
  });
});
