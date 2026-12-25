import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import type { AuthUser } from "@/lib/auth/login";
import { DomainError } from "@/server/errors";
import { addItems, placeOrder } from "@/server/pos/orders";
import { payOrder } from "@/server/pos/payments";
import { openShift } from "@/server/pos/shifts";
import { createPrintJob, reportPrintJob, type PrintJobTicket } from "@/server/printing/jobs";
import {
  createPrinter,
  deletePrinter,
  getPrintSettings,
  listPrinters,
  setDefaultPrinter,
  updatePrinter,
  updatePrintSettings,
} from "@/server/printing/printers";
import { printerInput, type PrinterInput } from "@/server/printing/schemas";
import { getPrinterStatus } from "@/server/printing/status";
import { resetTestDb } from "../reset";

const NOW = new Date("2031-06-10T06:00:00Z");
const PAY_AT = new Date("2031-06-10T07:00:00Z");

let admin: AuthUser;
let cashier: AuthUser;
let branchId: number;
let steamed5: number;
let coke: number;
let soup: number;

async function user(username: string): Promise<AuthUser> {
  const id = (await prisma.user.findUniqueOrThrow({ where: { username } })).id;
  return (await loadAuthUser(id, prisma))!;
}

async function variantId(productSlug: string, name: string): Promise<number> {
  return (await prisma.productVariant.findFirstOrThrow({ where: { name, product: { slug: productSlug } } })).id;
}

async function rejection(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => null,
    (e: unknown) => e,
  );
}

async function expectDomainError(p: Promise<unknown>, message: string | RegExp) {
  const err = await rejection(p);
  expect(err).toBeInstanceOf(DomainError);
  if (typeof message === "string") expect((err as DomainError).message).toBe(message);
  else expect((err as DomainError).message).toMatch(message);
}

const usb = (extra: Partial<PrinterInput> = {}): PrinterInput => ({
  name: `Counter ${randomUUID().slice(0, 6)}`,
  connectionType: "USB",
  systemPrinterName: "POS-58",
  paperWidthMm: 58,
  ...extra,
});

/** 2 × Chicken Steamed 5 pcs + 1 Coke = 260, unpaid. */
const place = () =>
  placeOrder(
    prisma,
    cashier,
    {
      idempotencyKey: randomUUID(),
      orderType: "DINE_IN",
      tableNo: "T4",
      items: [
        { variantId: steamed5, quantity: 2 },
        { variantId: coke, quantity: 1 },
      ],
    },
    NOW,
  );

const payCash = (orderId: number) =>
  payOrder(prisma, cashier, { orderId, paymentIdempotencyKey: randomUUID(), tenders: [{ method: "CASH", amount: "300" }] }, PAY_AT);

const ticket = (r: Awaited<ReturnType<typeof createPrintJob>>): PrintJobTicket => {
  expect("nothing" in r).toBe(false);
  return r as PrintJobTicket;
};

beforeAll(async () => {
  await resetTestDb();
  admin = await user("admin");
  cashier = await user("cashier");
  branchId = admin.branchId;
  steamed5 = await variantId("chicken-steamed-momo", "5 pcs");
  coke = await variantId("coke-250ml", "250ml");
  soup = await variantId("chicken-soup", "1 bowl");
  const registerId = (await prisma.cashRegister.findFirstOrThrow({ where: { name: "Counter 1" } })).id;
  await openShift(prisma, cashier, { registerId, openingBalance: "500" });
  await prisma.shopSettings.update({
    where: { branchId },
    data: { kitchenTicketEnabled: true, printBridgeToken: "secret-token", printBridgeUrl: "http://127.0.0.1:17777" },
  });
});

afterAll(async () => {
  await resetTestDb();
});

describe("printerInput", () => {
  it("rejects BLUETOOTH without a COM port and NETWORK with a bad IP", () => {
    const bt = printerInput.safeParse({ name: "BT printer", connectionType: "BLUETOOTH", paperWidthMm: 58 });
    expect(bt.success).toBe(false);
    expect(bt.error?.issues.map((i) => i.path.join("."))).toContain("comPort");

    const net = printerInput.safeParse({ name: "Kitchen", connectionType: "NETWORK", ipAddress: "192.168.1.300", paperWidthMm: 80 });
    expect(net.success).toBe(false);
    expect(net.error?.issues.map((i) => i.path.join("."))).toContain("ipAddress");

    expect(printerInput.safeParse({ name: "BT", connectionType: "BLUETOOTH", comPort: "COM3", baudRate: 12345, paperWidthMm: 58 }).success).toBe(false);
    expect(printerInput.safeParse({ name: "USB", connectionType: "USB", paperWidthMm: 58 }).success).toBe(false);
  });

  it("fills defaults: 58mm → 32 chars, BT baud 9600, NETWORK port 9100, drops other connection fields and unknown field keys", () => {
    const bt = printerInput.parse({ name: "BT", connectionType: "BLUETOOTH", comPort: "com4", ipAddress: "10.0.0.2", paperWidthMm: 58 });
    expect(bt).toMatchObject({ comPort: "COM4", baudRate: 9600, ipAddress: null, port: null, charsPerLine: 32 });
    const net = printerInput.parse({
      name: "Net",
      connectionType: "NETWORK",
      ipAddress: "192.168.1.50",
      paperWidthMm: 80,
      receiptFields: { unitPrices: false, bogus: true },
    });
    expect(net).toMatchObject({ port: 9100, charsPerLine: 48, systemPrinterName: null });
    expect(net.receiptFields!.unitPrices).toBe(false);
    expect(net.receiptFields!.logo).toBe(true);
    expect(net.receiptFields!.shopName).toBe(true);
    expect("bogus" in net.receiptFields!).toBe(false);
  });
});

describe("printer admin", () => {
  it("keeps one default per branch after setDefault / create-as-default", async () => {
    const a = await createPrinter(prisma, admin, usb({ isDefault: true }));
    const b = await createPrinter(prisma, admin, usb());
    expect(await prisma.printer.count({ where: { branchId, isDefault: true } })).toBe(1);

    await setDefaultPrinter(prisma, admin, b.id);
    const defaults = await prisma.printer.findMany({ where: { branchId, isDefault: true } });
    expect(defaults.map((p) => p.id)).toEqual([b.id]);

    await updatePrinter(prisma, admin, a.id, usb({ name: "Counter A", isDefault: true }));
    expect((await prisma.printer.findMany({ where: { branchId, isDefault: true } })).map((p) => p.id)).toEqual([a.id]);
  });

  it("rejects a duplicate name in the branch", async () => {
    const p = await createPrinter(prisma, admin, usb());
    await expectDomainError(createPrinter(prisma, admin, usb({ name: p.name })), "A printer with this name already exists");
  });

  it("deletes a printer without jobs, deactivates one with jobs", async () => {
    const p1 = await createPrinter(prisma, admin, usb());
    expect(await deletePrinter(prisma, admin, p1.id)).toEqual({ deleted: true });
    expect(await prisma.printer.findUnique({ where: { id: p1.id } })).toBeNull();

    const p2 = await createPrinter(prisma, admin, usb());
    await createPrintJob(prisma, admin, { kind: "TEST", printerId: p2.id });
    expect(await deletePrinter(prisma, admin, p2.id)).toEqual({ deleted: false });
    const row = await prisma.printer.findUniqueOrThrow({ where: { id: p2.id } });
    expect(row.isActive).toBe(false);
    expect(row.isDefault).toBe(false);
  });

  it("cashier (no printers.manage) cannot list printers or read the bridge token", async () => {
    expect(await rejection(listPrinters(prisma, cashier))).toBeInstanceOf(ForbiddenError);
    expect(await rejection(getPrintSettings(prisma, cashier))).toBeInstanceOf(ForbiddenError);
    expect(await rejection(createPrinter(prisma, cashier, usb()))).toBeInstanceOf(ForbiddenError);
    expect((await getPrintSettings(prisma, admin)).printBridgeToken).toBe("secret-token");
  });

  it("updatePrintSettings validates the bridge URL / label and never audits the token", async () => {
    await expect(
      updatePrintSettings(prisma, admin, { printBridgeUrl: "http://evil.com:17777", kitchenTicketEnabled: true, printCurrencyLabel: "Tk" }),
    ).rejects.toThrow();
    await expect(
      updatePrintSettings(prisma, admin, { printBridgeUrl: "http://localhost:17777", kitchenTicketEnabled: true, printCurrencyLabel: "৳" }),
    ).rejects.toThrow();
    const s = await updatePrintSettings(prisma, admin, {
      printBridgeUrl: "http://localhost:18888/",
      printBridgeToken: "new-token",
      kitchenTicketEnabled: true,
      printCurrencyLabel: "BDT",
    });
    expect(s).toEqual({ printBridgeUrl: "http://localhost:18888", printBridgeToken: "new-token", kitchenTicketEnabled: true, printCurrencyLabel: "BDT" });
    // Restore for the job tests.
    await updatePrintSettings(prisma, admin, {
      printBridgeUrl: "http://127.0.0.1:17777",
      printBridgeToken: "secret-token",
      kitchenTicketEnabled: true,
      printCurrencyLabel: "Tk",
    });
  });
});

describe("printer fixes", () => {
  it("codePage is an integer 0..255 (blank → null), stored as a string and exposed as a number; systemPrinterName ≤ 191", async () => {
    expect(printerInput.parse(usb({ codePage: "" })).codePage).toBeNull();
    expect(printerInput.parse(usb({ codePage: "16" })).codePage).toBe(16);
    expect(printerInput.parse(usb({ codePage: 0 })).codePage).toBe(0);
    for (const bad of [256, -1, 1.5, "cp437"]) expect(printerInput.safeParse(usb({ codePage: bad })).success).toBe(false);
    expect(printerInput.safeParse(usb({ systemPrinterName: "x".repeat(191) })).success).toBe(true);
    expect(printerInput.safeParse(usb({ systemPrinterName: "x".repeat(192) })).success).toBe(false);

    const p = await createPrinter(prisma, admin, usb({ codePage: 16 }));
    expect(p.codePage).toBe(16);
    expect((await prisma.printer.findUniqueOrThrow({ where: { id: p.id } })).codePage).toBe("16");
  });

  it("updatePrinter keeps isDefault and receiptFields when omitted", async () => {
    const input = usb({ isDefault: true, receiptFields: { unitPrices: false, logo: true } });
    const p = await createPrinter(prisma, admin, input);
    const { isDefault: _d, receiptFields: _f, ...partial } = input;
    void _d;
    void _f;
    const u = await updatePrinter(prisma, admin, p.id, { ...partial, copies: 2 });
    expect(u.isDefault).toBe(true);
    expect(u.copies).toBe(2);
    expect(u.receiptFields.unitPrices).toBe(false);
    expect(u.receiptFields.logo).toBe(true);
    const off = await updatePrinter(prisma, admin, p.id, { ...partial, isDefault: false, receiptFields: {} });
    expect(off.isDefault).toBe(false);
    expect(off.receiptFields.unitPrices).toBe(true);
  });

  it("deletePrinter deactivates when the hard delete hits a foreign-key race (P2003)", async () => {
    const p = await createPrinter(prisma, admin, usb());
    // Simulate a job inserted between the count and the delete.
    const racy = new Proxy(prisma, {
      get(target, prop, recv) {
        if (prop !== "$transaction") return Reflect.get(target, prop, recv);
        return (fn: (tx: unknown) => Promise<unknown>) =>
          target.$transaction((tx) =>
            fn(
              new Proxy(tx, {
                get(t, k, r) {
                  if (k !== "printer") return Reflect.get(t, k, r);
                  return new Proxy(t.printer, {
                    get(pt, pk, pr) {
                      if (pk === "delete")
                        return () => {
                          throw new Prisma.PrismaClientKnownRequestError("FK", { code: "P2003", clientVersion: "test" });
                        };
                      return Reflect.get(pt, pk, pr);
                    },
                  });
                },
              }),
            ),
          );
      },
    });
    expect(await deletePrinter(racy, admin, p.id)).toEqual({ deleted: false });
    expect((await prisma.printer.findUniqueOrThrow({ where: { id: p.id } })).isActive).toBe(false);
  });
});

describe("createPrintJob", () => {
  let counter: number;
  let kitchen: number;

  beforeAll(async () => {
    counter = (await createPrinter(prisma, admin, usb({ name: "Front counter", isDefault: true, receiptFields: { unitPrices: false } }))).id;
    kitchen = (
      await createPrinter(prisma, admin, {
        name: "Kitchen LAN",
        connectionType: "NETWORK",
        ipAddress: "192.168.1.60",
        paperWidthMm: 80,
        printsKitchenTickets: true,
      })
    ).id;
  });

  beforeEach(async () => {
    // Other tests may have moved the default.
    await setDefaultPrinter(prisma, admin, counter);
  });

  it("RECEIPT on an unpaid order → DomainError; BILL on a paid order → DomainError", async () => {
    const o = await place();
    await expectDomainError(createPrintJob(prisma, cashier, { kind: "RECEIPT", orderId: o.id }), /not paid/);
    await expectDomainError(createPrintJob(prisma, cashier, { kind: "REPRINT", orderId: o.id }), /not paid/);
    await payCash(o.id);
    await expectDomainError(createPrintJob(prisma, cashier, { kind: "BILL", orderId: o.id }), /already paid/);
  });

  it("BILL on an unpaid order: default printer, bridge, isBill, field toggles, money strings equal the order's", async () => {
    const o = await place();
    const t = ticket(await createPrintJob(prisma, cashier, { kind: "BILL", orderId: o.id }));
    expect(t.printer.id).toBe(counter);
    expect(t.bridge).toEqual({ url: "http://127.0.0.1:17777", token: "secret-token" });
    expect(t.payload.type).toBe("receipt");
    if (t.payload.type !== "receipt") return;
    expect(t.payload.fields.unitPrices).toBe(false);
    expect(t.payload.fields.shopName).toBe(true);
    expect(t.payload.data.isBill).toBe(true);
    expect(t.payload.data.total).toBe(o.total);
    expect(t.payload.data.payments).toEqual([]);
    const job = await prisma.printJob.findUniqueOrThrow({ where: { id: t.jobId } });
    expect(job).toMatchObject({ kind: "BILL", status: "PENDING", attempts: 0, orderId: o.id, printerId: counter, userId: cashier.id });
  });

  it("RECEIPT on a paid order: money strings equal the order's; REPRINT returns isReprint: true", async () => {
    const o = await place();
    const paid = (await payCash(o.id)).order;
    const t = ticket(await createPrintJob(prisma, cashier, { kind: "RECEIPT", orderId: o.id }));
    if (t.payload.type !== "receipt") throw new Error("expected receipt");
    const d = t.payload.data;
    expect(d.isBill).toBe(false);
    expect(d.isReprint).toBeFalsy();
    expect(d.invoiceNo).toBe(paid.invoiceNo);
    expect([d.subtotal, d.tax, d.total, d.paid, d.change]).toEqual([paid.subtotal, paid.taxAmount, paid.total, paid.paidAmount, paid.changeAmount]);
    expect(d.total).toBe("260.00");
    expect(d.change).toBe("40.00");
    expect(d.payments).toEqual([{ method: "CASH", amount: "260.00" }]);
    expect(d.items.map((i) => [i.name, i.variant, i.quantity, i.unitPrice, i.lineTotal])).toEqual(
      paid.items.map((i) => [i.productName, i.variantName, i.quantity, i.unitPrice, i.lineTotal]),
    );
    expect(d.items.map((i) => [i.gross, i.discount])).toEqual([
      ["200.00", "0.00"],
      ["60.00", "0.00"],
    ]);
    expect(d.rounding).toBe(paid.roundingAdjustment);
    expect(d.taxLabel).toBe("VAT 0%");
    expect(d.issuedAt).toBe(PAY_AT.toISOString());

    const r = ticket(await createPrintJob(prisma, cashier, { kind: "REPRINT", orderId: o.id }));
    if (r.payload.type !== "receipt") throw new Error("expected receipt");
    expect(r.payload.data.isReprint).toBe(true);
    expect((await prisma.printJob.findUniqueOrThrow({ where: { id: r.jobId } })).kind).toBe("REPRINT");
  });

  it("RF2: KITCHEN twice concurrently on a new order → one gets 2 items, the other { nothing: true }; items marked once", async () => {
    const o = await place();
    const results = await Promise.all([
      createPrintJob(prisma, cashier, { kind: "KITCHEN", orderId: o.id }),
      createPrintJob(prisma, cashier, { kind: "KITCHEN", orderId: o.id }),
    ]);
    const sent = results.filter((r) => !("nothing" in r)) as PrintJobTicket[];
    const nothing = results.filter((r) => "nothing" in r);
    expect(sent).toHaveLength(1);
    expect(nothing).toEqual([{ nothing: true }]);
    const t = sent[0];
    expect(t.printer.id).toBe(kitchen);
    if (t.payload.type !== "kitchen") throw new Error("expected kitchen");
    expect(t.payload.data.items).toHaveLength(2);
    expect(t.payload.data.items.map((i) => i.quantity)).toEqual([2, 1]);
    expect(JSON.stringify(t.payload.data)).not.toMatch(/price|total/i);
    expect(await prisma.printJob.count({ where: { orderId: o.id, kind: "KITCHEN" } })).toBe(1);
    expect(await prisma.orderItem.count({ where: { orderId: o.id, kitchenSentAt: null } })).toBe(0);
  });

  it("after addItems, KITCHEN returns only the new items; kitchen reprint re-sends all sent items", async () => {
    const o = await place();
    ticket(await createPrintJob(prisma, cashier, { kind: "KITCHEN", orderId: o.id }));
    await addItems(prisma, cashier, o.id, [{ variantId: soup, quantity: 1 }]);
    const t = ticket(await createPrintJob(prisma, cashier, { kind: "KITCHEN", orderId: o.id }));
    if (t.payload.type !== "kitchen") throw new Error("expected kitchen");
    expect(t.payload.data.items).toEqual([{ name: "Chicken Soup", variant: "1 bowl", quantity: 1 }]);
    expect(await createPrintJob(prisma, cashier, { kind: "KITCHEN", orderId: o.id })).toEqual({ nothing: true });

    const r = ticket(await createPrintJob(prisma, cashier, { kind: "KITCHEN", orderId: o.id, reprint: true }));
    if (r.payload.type !== "kitchen") throw new Error("expected kitchen");
    expect(r.payload.data.isReprint).toBe(true);
    expect(r.payload.data.items).toHaveLength(3);
  });

  it("KITCHEN falls back to the default printer; a no-op when kitchen tickets are off (nothing marked, no job)", async () => {
    await prisma.printer.update({ where: { id: kitchen }, data: { isActive: false } });
    try {
      const o = await place();
      const t = ticket(await createPrintJob(prisma, cashier, { kind: "KITCHEN", orderId: o.id }));
      expect(t.printer.id).toBe(counter);
    } finally {
      await prisma.printer.update({ where: { id: kitchen }, data: { isActive: true } });
    }
    await prisma.shopSettings.update({ where: { branchId }, data: { kitchenTicketEnabled: false } });
    try {
      const o = await place();
      expect(await createPrintJob(prisma, cashier, { kind: "KITCHEN", orderId: o.id })).toEqual({ nothing: true });
      expect(await prisma.orderItem.count({ where: { orderId: o.id, kitchenSentAt: { not: null } } })).toBe(0);
      expect(await prisma.printJob.count({ where: { orderId: o.id } })).toBe(0);
    } finally {
      await prisma.shopSettings.update({ where: { branchId }, data: { kitchenTicketEnabled: true } });
    }
  });

  it("RECEIPT on a (partly) refunded sale → use Reprint; REPRINT still works", async () => {
    const o = await place();
    await payCash(o.id);
    for (const status of ["PARTIALLY_REFUNDED", "REFUNDED"] as const) {
      await prisma.order.update({ where: { id: o.id }, data: { paymentStatus: status } });
      await expectDomainError(createPrintJob(prisma, cashier, { kind: "RECEIPT", orderId: o.id }), "This sale was refunded — use Reprint");
      ticket(await createPrintJob(prisma, cashier, { kind: "REPRINT", orderId: o.id }));
    }
  });

  it("no active default printer → friendly DomainError", async () => {
    await prisma.printer.updateMany({ where: { branchId }, data: { isDefault: false } });
    const o = await place();
    await expectDomainError(createPrintJob(prisma, cashier, { kind: "BILL", orderId: o.id }), "No printer set up — add one in Settings → Printers");
  });

  it("TEST needs printers.manage and returns the test info; may target an inactive printer of the same branch only", async () => {
    expect(await rejection(createPrintJob(prisma, cashier, { kind: "TEST", printerId: counter }))).toBeInstanceOf(ForbiddenError);
    const t = ticket(await createPrintJob(prisma, admin, { kind: "TEST", printerId: kitchen }));
    expect(t.payload).toEqual({ type: "test", info: { printerName: "Kitchen LAN", charsPerLine: 48, paperWidthMm: 80 } });

    const off = await createPrinter(prisma, admin, usb({ isActive: false }));
    expect(ticket(await createPrintJob(prisma, admin, { kind: "TEST", printerId: off.id })).printer.id).toBe(off.id);
    await expectDomainError(createPrintJob(prisma, { ...admin, branchId: branchId + 9999 }, { kind: "TEST", printerId: off.id }), "Printer not found");
  });

  it("orders of another branch are not found", async () => {
    const other = await prisma.branch.create({ data: { code: `T3P${Date.now() % 100000}`, name: "Other branch" } });
    try {
      const o = await place();
      const outsider = { ...cashier, branchId: other.id };
      await expectDomainError(createPrintJob(prisma, outsider, { kind: "BILL", orderId: o.id }), "Order not found");
      await expectDomainError(createPrintJob(prisma, outsider, { kind: "KITCHEN", orderId: o.id }), "Order not found");
    } finally {
      await prisma.branch.delete({ where: { id: other.id } });
    }
  });
});

describe("reportPrintJob", () => {
  it("updates status and attempts; error kept for failures", async () => {
    const p = await createPrinter(prisma, admin, usb({ isDefault: true }));
    const o = await place();
    const t = ticket(await createPrintJob(prisma, cashier, { kind: "BILL", orderId: o.id }));
    expect(t.printer.id).toBe(p.id);

    const failed = await reportPrintJob(prisma, cashier, t.jobId, { status: "FAILED", error: "Bridge offline" });
    expect(failed).toMatchObject({ status: "FAILED", error: "Bridge offline", attempts: 1 });
    const ok = await reportPrintJob(prisma, cashier, t.jobId, { status: "FALLBACK_BROWSER", error: "Timeout" });
    expect(ok).toMatchObject({ status: "FALLBACK_BROWSER", attempts: 2 });
    const done = await reportPrintJob(prisma, cashier, t.jobId, { status: "SUCCESS" });
    expect(done).toMatchObject({ status: "SUCCESS", error: null, attempts: 3 });
    expect(await rejection(reportPrintJob(prisma, cashier, t.jobId, { status: "FAILED", error: "x".repeat(1001) }))).toBeTruthy();
  });

  it("a job of another branch → not found", async () => {
    const t = ticket(await createPrintJob(prisma, cashier, { kind: "BILL", orderId: (await place()).id }));
    const outsider = { ...cashier, branchId: branchId + 9999 };
    await expectDomainError(reportPrintJob(prisma, outsider, t.jobId, { status: "SUCCESS" }), "Print job not found");
    expect((await prisma.printJob.findUniqueOrThrow({ where: { id: t.jobId } })).attempts).toBe(0);
  });
});

describe("getPrinterStatus", () => {
  it("kitchen tickets: setting on AND (an active kitchen printer OR an active default); no token", async () => {
    await prisma.printer.updateMany({ where: { branchId }, data: { isDefault: false, printsKitchenTickets: false } });
    await prisma.shopSettings.update({ where: { branchId }, data: { kitchenTicketEnabled: true } });
    expect((await getPrinterStatus(prisma, cashier)).kitchenTickets).toBe(false);

    const d = await createPrinter(prisma, admin, usb({ isDefault: true, paperWidthMm: 80 }));
    const s = await getPrinterStatus(prisma, cashier);
    expect(s.kitchenTickets).toBe(true);
    expect(s.defaultPrinter).toMatchObject({ id: d.id, connectionType: "USB", paperWidthMm: 80, charsPerLine: 48 });
    expect(JSON.stringify(s)).not.toContain("secret-token");

    await prisma.printer.update({ where: { id: d.id }, data: { isDefault: false, printsKitchenTickets: true } });
    expect((await getPrinterStatus(prisma, cashier)).kitchenTickets).toBe(true);

    await prisma.shopSettings.update({ where: { branchId }, data: { kitchenTicketEnabled: false } });
    try {
      expect((await getPrinterStatus(prisma, cashier)).kitchenTickets).toBe(false);
    } finally {
      await prisma.shopSettings.update({ where: { branchId }, data: { kitchenTicketEnabled: true } });
    }
  });
});
