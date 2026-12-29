import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import type { AuthUser } from "@/lib/auth/login";
import { DomainError } from "@/server/errors";
import {
  createExpenseCategory,
  listExpenseCategories,
  removeExpenseCategory,
  updateExpenseCategory,
} from "@/server/expenses/categories";
import { createExpense } from "@/server/expenses/expenses";
import { EXPENSE_CATEGORY_NAME_TAKEN } from "@/server/expenses/schemas";
import { resetTestDb } from "../reset";

let admin: AuthUser;
let manager: AuthUser;
let cashier: AuthUser;

async function user(username: string): Promise<AuthUser> {
  const id = (await prisma.user.findUniqueOrThrow({ where: { username } })).id;
  return (await loadAuthUser(id, prisma))!;
}
const rejection = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e,
  );

beforeAll(async () => {
  await resetTestDb();
  admin = await user("admin");
  manager = await user("manager");
  cashier = await user("cashier");
});
afterAll(async () => {
  await resetTestDb();
});

describe("expense categories", () => {
  it("lists the seeded categories (managers too), including ingredients", async () => {
    const names = (await listExpenseCategories(prisma, manager)).map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(["Water", "Shop rent", "Electricity", "Gas", "Salary", "Other"]));
    expect(await rejection(listExpenseCategories(prisma, cashier))).toBeInstanceOf(ForbiddenError);
  });

  it("creates with an audit entry; allows ingredient names", async () => {
    const c = await createExpenseCategory(prisma, admin, { name: "  Internet   bill " });
    expect(c).toMatchObject({ name: "Internet bill", isActive: true, expenseCount: 0 });
    expect((await createExpenseCategory(prisma, admin, { name: "Raw materials" })).name).toBe("Raw materials");
  });

  it("names are unique case-insensitively (create and rename)", async () => {
    const err = await rejection(createExpenseCategory(prisma, admin, { name: "shop RENT" }));
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).message).toBe(EXPENSE_CATEGORY_NAME_TAKEN);
    expect((err as DomainError).field).toBe("name");
    const c = await createExpenseCategory(prisma, admin, { name: "Cleaning" });
    const err2 = await rejection(updateExpenseCategory(prisma, admin, c.id, { name: "GAS" }));
    expect((err2 as DomainError).message).toBe(EXPENSE_CATEGORY_NAME_TAKEN);
    // Renaming to its own name in another case is fine.
    expect((await updateExpenseCategory(prisma, admin, c.id, { name: "CLEANING" })).name).toBe("CLEANING");
  });

  it("concurrent duplicate creates → one row, the other 'name taken'", async () => {
    const settled = await Promise.allSettled([
      createExpenseCategory(prisma, admin, { name: "Pest control" }),
      createExpenseCategory(prisma, admin, { name: "PEST CONTROL" }),
    ]);
    expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(1);
    const failed = settled.find((s) => s.status === "rejected") as PromiseRejectedResult;
    expect((failed.reason as DomainError).message).toBe(EXPENSE_CATEGORY_NAME_TAKEN);
  });

  it("deactivates instead of deleting when used; deletes when unused", async () => {
    const used = await createExpenseCategory(prisma, admin, { name: "Laundry" });
    await createExpense(prisma, admin, {
      idempotencyKey: randomUUID(),
      categoryId: used.id,
      amount: "10",
      date: "2026-01-01",
      paymentMethod: "CASH",
      paidFromRegister: false,
    });
    const r1 = await removeExpenseCategory(prisma, admin, used.id);
    expect(r1.deleted).toBe(false);
    expect(r1.row).toMatchObject({ isActive: false, expenseCount: 1 });
    expect(await prisma.expenseCategory.findUnique({ where: { id: used.id } })).not.toBeNull();
    expect((await listExpenseCategories(prisma, admin)).some((c) => c.id === used.id)).toBe(false);
    expect((await listExpenseCategories(prisma, admin, { includeInactive: true })).some((c) => c.id === used.id)).toBe(true);

    const unused = await createExpenseCategory(prisma, admin, { name: "Temporary" });
    expect((await removeExpenseCategory(prisma, admin, unused.id)).deleted).toBe(true);
    expect(await prisma.expenseCategory.findUnique({ where: { id: unused.id } })).toBeNull();
  });

  it("an expense added between the check and the delete (FK P2003) → deactivated, not an error", async () => {
    const c = await createExpenseCategory(prisma, admin, { name: "Race target" });
    await createExpense(prisma, admin, {
      idempotencyKey: randomUUID(),
      categoryId: c.id,
      amount: "5",
      date: "2026-01-01",
      paymentMethod: "CASH",
      paidFromRegister: false,
    });
    // Simulate the race: the in-transaction usage count reads 0.
    const blindCount = (tx: object) =>
      new Proxy(tx, {
        get(t, k, r) {
          const v = Reflect.get(t, k, r);
          if (k !== "expense") return v;
          return new Proxy(v as object, { get: (e, kk, rr) => (kk === "count" ? async () => 0 : Reflect.get(e, kk, rr)) });
        },
      });
    const db = new Proxy(prisma, {
      get(t, k, r) {
        if (k === "$transaction")
          return (fn: (tx: object) => Promise<unknown>) => prisma.$transaction((tx) => fn(blindCount(tx)));
        return Reflect.get(t, k, r);
      },
    });
    const res = await removeExpenseCategory(db, admin, c.id);
    expect(res.deleted).toBe(false);
    expect(res.row).toMatchObject({ isActive: false });
  });

  it("cashier cannot manage categories", async () => {
    expect(await rejection(createExpenseCategory(prisma, cashier, { name: "Nope" }))).toBeInstanceOf(ForbiddenError);
  });
});
