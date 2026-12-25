import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { resetTestDb } from "./reset";

let branchId: number;
let cashierId: number;
let seq = 0;
const uniq = () => `${Date.now()}-${++seq}`;

function orderData(overrides: Partial<Prisma.OrderUncheckedCreateInput> = {}) {
  return {
    branchId,
    cashierId,
    invoiceNo: `MB-20261210-${uniq()}`,
    idempotencyKey: `idem-${uniq()}`,
    subtotal: "100.00",
    total: "100.00",
    ...overrides,
  } satisfies Prisma.OrderUncheckedCreateInput;
}

async function expectP2002(p: Promise<unknown>) {
  await expect(p).rejects.toSatisfy(
    (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002",
  );
}

beforeAll(async () => {
  const branch = await prisma.branch.create({ data: { name: "Test Branch", code: `T-${uniq()}` } });
  const role = await prisma.role.create({ data: { name: `ROLE_${uniq()}` } });
  const user = await prisma.user.create({
    data: {
      username: `cashier-${uniq()}`,
      passwordHash: "x",
      name: "Test Cashier",
      roleId: role.id,
      branchId: branch.id,
    },
  });
  branchId = branch.id;
  cashierId = user.id;
});

afterAll(async () => {
  // Remove the rows this file created and restore the seeded state for later files.
  await resetTestDb();
  await prisma.$disconnect();
});

describe("Order uniqueness", () => {
  it("rejects a duplicate (branchId, invoiceNo) with P2002", async () => {
    const invoiceNo = `MB-20261210-${uniq()}`;
    await prisma.order.create({ data: orderData({ invoiceNo }) });
    await expectP2002(prisma.order.create({ data: orderData({ invoiceNo }) }));
  });

  it("allows the same invoiceNo in a different branch", async () => {
    const other = await prisma.branch.create({ data: { name: "Other", code: `O-${uniq()}` } });
    const invoiceNo = `MB-20261210-${uniq()}`;
    await prisma.order.create({ data: orderData({ invoiceNo }) });
    await expect(
      prisma.order.create({ data: orderData({ invoiceNo, branchId: other.id }) }),
    ).resolves.toBeTruthy();
  });

  it("rejects a duplicate idempotencyKey with P2002", async () => {
    const idempotencyKey = `idem-${uniq()}`;
    await prisma.order.create({ data: orderData({ idempotencyKey }) });
    await expectP2002(prisma.order.create({ data: orderData({ idempotencyKey }) }));
  });

  it("rejects a duplicate paymentIdempotencyKey with P2002", async () => {
    const paymentIdempotencyKey = `pay-${uniq()}`;
    await prisma.order.create({ data: orderData({ paymentIdempotencyKey }) });
    await expectP2002(prisma.order.create({ data: orderData({ paymentIdempotencyKey }) }));
  });
});

describe("OrderItem snapshots", () => {
  it("survives deletion of its ProductVariant with variantId null and snapshot intact", async () => {
    const category = await prisma.category.create({
      data: { name: "Steam Momo", slug: `steam-${uniq()}`, isMomo: true },
    });
    const product = await prisma.product.create({
      data: { categoryId: category.id, name: "Chicken Steam Momo", slug: `csm-${uniq()}`, isMomo: true },
    });
    const variant = await prisma.productVariant.create({
      data: { productId: product.id, name: "8 pcs", piecesPerUnit: 8, price: "220.00", costPrice: "90.00" },
    });
    const order = await prisma.order.create({
      data: {
        ...orderData(),
        items: {
          create: {
            productId: product.id,
            variantId: variant.id,
            productName: "Chicken Steam Momo",
            variantName: "8 pcs",
            categoryId: category.id,
            categoryName: "Steam Momo",
            isMomo: true,
            piecesPerUnit: 8,
            unitPrice: "220.00",
            unitCost: "90.00",
            quantity: 2,
            lineTotal: "440.00",
          },
        },
      },
      include: { items: true },
    });

    await prisma.productVariant.delete({ where: { id: variant.id } });

    const item = await prisma.orderItem.findUniqueOrThrow({ where: { id: order.items[0].id } });
    expect(item.variantId).toBeNull();
    expect(item.productId).toBe(product.id);
    expect(item.variantName).toBe("8 pcs");
    expect(item.piecesPerUnit).toBe(8);
    expect(item.unitPrice.toString()).toBe("220");
  });
});
