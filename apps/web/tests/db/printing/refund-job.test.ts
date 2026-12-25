import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { prisma } from "@/lib/db";
import type { AuthUser } from "@/lib/auth/login";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { createPrintJob, reportPrintJob, type PrintJobTicket } from "@/server/printing/jobs";
import { REFUND_NOT_FOUND } from "@/server/printing/schemas";
import { createFixtures } from "../fixtures/orders";

/*
 * REFUND print jobs (refund slips). Shared test DB: every row is created here
 * (fixture orders + refunds, a printer) and removed by id in afterAll.
 */

const TOKEN = `RJ${Date.now().toString(36).toUpperCase()}`;
const PAID_AT = new Date("2032-03-04T06:00:00Z");
const REFUND_AT = new Date("2032-03-04T09:30:00Z");

const fx = createFixtures(prisma);
let manager: AuthUser;
let cashier: AuthUser;
let printerId: number;
let orderId: number;
let invoiceNo: string;
let refundId: number;
let otherBranchRefundId: number;
let steamedItemId: number;
let cokeItemId: number;

async function rejection(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => null,
    (e: unknown) => e,
  );
}

beforeAll(async () => {
  manager = (await loadAuthUser(await fx.userId("manager"), prisma))!;
  cashier = (await loadAuthUser(await fx.userId("cashier"), prisma))!;
  const printer = await prisma.printer.create({
    data: { branchId: manager.branchId, name: `Refund slips ${TOKEN}`, connectionType: "NETWORK", ipAddress: "192.168.1.60", port: 9100, paperWidthMm: 58, charsPerLine: 32 },
  });
  printerId = printer.id;

  const order = await fx.order({
    cashierId: cashier.id,
    completedAt: PAID_AT,
    status: "PARTIALLY_REFUNDED",
    paymentStatus: "PARTIALLY_REFUNDED",
    items: [
      { productSlug: "chicken-steamed-momo", variantName: "5 pcs", quantity: 2, refundedQty: 1 },
      { productSlug: "coke-250ml", variantName: "250ml", quantity: 1, refundedQty: 1 },
    ],
  });
  orderId = order.id;
  invoiceNo = order.invoiceNo;
  steamedItemId = order.items.find((i) => i.productName === "Chicken Steamed Momo")!.id;
  cokeItemId = order.items.find((i) => i.productName === "Coke 250ml")!.id;
  const refund = await fx.refund(orderId, "160.00", REFUND_AT, manager.id, undefined, [
    { orderItemId: steamedItemId, quantity: 1, amount: "100.00" },
    { orderItemId: cokeItemId, quantity: 1, amount: "60.00" },
  ]);
  refundId = refund.id;

  const b2 = await fx.branch(`RJ${Date.now().toString(36).toUpperCase()}`.slice(0, 20));
  const other = await fx.order({
    branchId: b2.branchId,
    cashierId: manager.id,
    completedAt: PAID_AT,
    items: [{ productSlug: "coke-250ml", variantName: "250ml", quantity: 1, refundedQty: 1 }],
  });
  otherBranchRefundId = (await fx.refund(other.id, "60.00", REFUND_AT, manager.id, b2.branchId)).id;
});

afterAll(async () => {
  await prisma.printJob.deleteMany({ where: { orderId: { in: fx.ids.orders } } });
  if (printerId) await prisma.printer.delete({ where: { id: printerId } });
  await fx.cleanup();
});

describe("createPrintJob — REFUND", () => {
  it("returns a refund-slip ticket and records a REFUND job on the refund's order", async () => {
    const res = await createPrintJob(prisma, manager, { kind: "REFUND", refundId, printerId });
    expect("nothing" in res).toBe(false);
    const t = res as PrintJobTicket;
    expect(t.printer).toMatchObject({ id: printerId, connectionType: "NETWORK", charsPerLine: 32 });
    expect(t.payload.type).toBe("refund");
    if (t.payload.type !== "refund") return;
    expect(t.payload.data).toMatchObject({
      invoiceNo,
      refundId,
      refundedAt: REFUND_AT.toISOString(),
      staffName: "Manager",
      total: "160.00",
      method: "CASH",
      reason: "fixture",
      items: [
        { name: "Chicken Steamed Momo", variant: "5 pcs", quantity: 1, amount: "100.00" },
        { name: "Coke 250ml", variant: "250ml", quantity: 1, amount: "60.00" },
      ],
    });
    expect(t.payload.data.shop.printCurrencyLabel).toBeTruthy();
    expect(t.payload.fields).toMatchObject({ shopName: true });

    const job = await prisma.printJob.findUniqueOrThrow({ where: { id: t.jobId } });
    expect(job).toMatchObject({ kind: "REFUND", status: "PENDING", orderId, printerId, userId: manager.id });

    const reported = await reportPrintJob(prisma, manager, t.jobId, { status: "FALLBACK_BROWSER", error: "bridge offline" });
    expect(reported).toMatchObject({ kind: "REFUND", status: "FALLBACK_BROWSER", attempts: 1 });
  });

  it("a refund of another branch is not found", async () => {
    const err = await rejection(createPrintJob(prisma, manager, { kind: "REFUND", refundId: otherBranchRefundId, printerId }));
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).message).toBe(REFUND_NOT_FOUND);
    const missing = await rejection(createPrintJob(prisma, manager, { kind: "REFUND", refundId: 2_000_000_000, printerId }));
    expect((missing as DomainError).message).toBe(REFUND_NOT_FOUND);
    expect(await prisma.printJob.count({ where: { kind: "REFUND", orderId: { in: fx.ids.orders.slice(1) } } })).toBe(0);
  });

  it("needs orders.refund", async () => {
    expect(await rejection(createPrintJob(prisma, cashier, { kind: "REFUND", refundId, printerId }))).toBeInstanceOf(ForbiddenError);
  });

  it("needs both orders.refund and pos.sell", async () => {
    const refundOnly = { ...manager, permissions: manager.permissions.filter((p) => p !== "pos.sell") };
    expect(refundOnly.permissions).toContain("orders.refund");
    expect(await rejection(createPrintJob(prisma, refundOnly, { kind: "REFUND", refundId, printerId }))).toBeInstanceOf(ForbiddenError);
    expect(manager.permissions).toEqual(expect.arrayContaining(["orders.refund", "pos.sell"]));
    expect(await rejection(createPrintJob(prisma, manager, { kind: "REFUND", refundId, printerId }))).toBeNull();
  });

  it("needs a refundId", async () => {
    expect(await rejection(createPrintJob(prisma, manager, { kind: "REFUND", printerId }))).toBeInstanceOf(ZodError);
  });
});
